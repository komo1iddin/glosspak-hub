import "server-only";

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { collect } from "@/server/core/agentTools";
import { isLocale, type Locale } from "@/server/core/auth";
import { nowLocal } from "@/server/core/dates";
import { initDb, openDb } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { ClaudeLLM, EFFORTS, PRICES, type Effort } from "@/server/core/llm";
import { readonlyPath, ReadOnlyDB } from "@/server/core/readonly";
import { load, type CliArgs, type CliCommand, type CliIo } from "@/server/core/registry";
import { configDir, defaultOrgNames, parseYamlFile, type Settings } from "@/server/core/settings";
import { resolve as resolveOrgs } from "@/server/modules/base";

import { cmdAgentEval } from "./agentEval";
import { companyBlock } from "./memory";
import { fill, isOk, judge, missing, numbersIn, parseCases, summary, type Case, type Result } from "./evals";
import type { Emit } from "./loop";
import { llmSettings, loadRules, type AssistantRules } from "./rules";
import type { PageInfo, Selection } from "./schema";
import { badAnswers, evalDraft, weeklyUsage } from "./usage";
import { ask, monthCost, type Asked } from "./service";
import { telegramCommand } from "./telegram/cli";

const SQL_SHOWN = 160;
const USD_PER_CASE = [0.1, 0.5] as const;
const NOTE: Record<string, string> = {
    refused: "Model bu savolga javob bermadi. Savolni boshqacha so'rab ko'ring.",
    max_steps: "Javob topilmadi: ma'lumot so'rash soni chegarasiga yetdi. Savolni toraytirib so'rab ko'ring.",
    max_tokens: "(Javob uzunlik chegarasida uzildi.)",
};

const str = (a: CliArgs, k: string) => (typeof a.options[k] === "string" ? (a.options[k] as string) : undefined);

function say(out: (s: string) => void): Emit {
    return (kind, data) => {
        if (kind === "tool") {
            const input = data.input as Record<string, unknown>;
            const shown = String(input.sql ?? JSON.stringify(input)).split(/\s+/).filter(Boolean).join(" ");
            out(`  > ${String(data.name)}: ${shown.slice(0, SQL_SHOWN)}${shown.length > SQL_SHOWN ? "..." : ""}`);
        } else if (kind === "tool_done") {
            out(data.error ? `    ! ${String(data.error)}` : `    ${data.rows !== null ? `${String(data.rows)} qator` : "tayyor"}, ${String(data.ms)} ms`);
        }
    };
}

type AskExtra = { focus?: { page?: PageInfo | null; selection?: Selection | null }; web?: boolean; code?: boolean; clarify?: boolean; orgChosen?: boolean };

async function askAll(settings: Settings, rules: AssistantRules, question: string, opts: { chatId?: number | null; locale?: Locale; emit?: Emit } & AskExtra = {}): Promise<Asked> {
    const modules = await load();
    await initDb(settings.databasePath, modules);
    const db = openDb(settings.databasePath);
    const perms = modules.flatMap((m) => (m.permissions ?? []).map(([p]) => p));
    const names = defaultOrgNames();
    const [orgs] = resolveOrgs(db, names);
    return ask(db, {
        dbPath: readonlyPath(settings.databasePath), rules, kit: collect(modules, perms), llm: new ClaudeLLM(settings.anthropicApiKey, llmSettings(rules)),
        question, locale: opts.locale ?? "uz-Cyrl", chatId: opts.chatId ?? null, orgNames: names.length ? names : null, orgsChosen: opts.orgChosen, orgs, perms, emit: opts.emit,
        focus: opts.focus, web: opts.web, code: opts.code, clarify: opts.clarify, source: "cli",
    });
}

function answerText(res: Asked): string {
    if (res.status === "error") return `Xato: ${res.errorMessage ?? res.errorCode ?? ""}`;
    return [res.plain, NOTE[res.status]].filter(Boolean).join("\n\n");
}

async function cmdAsk(a: CliArgs, settings: Settings, out: (s: string) => void): Promise<number> {
    const question = a.positional.slice(1).join(" ");
    if (!question) throw new HubError('hub assistant ask "savol" [--chat N] [--locale uz-Cyrl|ru] [--web] [--code]', "usage");
    const chat = str(a, "chat");
    const locale = str(a, "locale") ?? "uz-Cyrl";
    if (!isLocale(locale)) throw new HubError(`--locale uz-Cyrl yoki ru bo'lishi kerak: ${locale}`, "usage");
    let res: Asked;
    try {
        res = await askAll(settings, loadRules(), question, { chatId: chat ? Number(chat) : null, locale, emit: say(out), web: a.options.web === true, code: a.options.code === true });
    } catch (exc) {
        if (!(exc instanceof HubError) || exc.code === "usage") throw exc;
        out(`Xato: ${exc.message}`);
        return 1;
    }
    out("");
    out(answerText(res));
    out(`\n[${res.status}] ${res.model}, $${res.costUsd.toFixed(4)}, suhbat #${res.chatId} (davom ettirish: hub assistant ask --chat ${res.chatId} "...")`);
    return res.status === "ok" ? 0 : 1;
}

async function cmdUsage(settings: Settings, out: (s: string) => void): Promise<number> {
    await initDb(settings.databasePath);
    const rules = loadRules();
    const now = new Date();
    const spent = monthCost(openDb(settings.databasePath), now);
    out(`${nowLocal(now).slice(0, 7)}: $${spent.toFixed(2)} / $${rules.monthlyBudgetUsd} (${rules.model}, effort ${rules.effort})`);
    return 0;
}

async function cmdBad(a: CliArgs, settings: Settings, out: (s: string) => void): Promise<number> {
    await initDb(settings.databasePath);
    const bad = badAnswers(openDb(settings.databasePath), { days: Number(str(a, "days") ?? 30) });
    if (a.options.draft === true) {
        out(evalDraft(bad));
        return 0;
    }
    if (!bad.length) out("Yomon baholangan javob yo'q.");
    for (const b of bad) out(`#${b.messageId} ${b.askedAt} ${b.user || "-"} (${b.source ?? "?"}): ${b.question.slice(0, 120)}`);
    return 0;
}

async function cmdWeekly(a: CliArgs, settings: Settings, out: (s: string) => void): Promise<number> {
    await initDb(settings.databasePath);
    for (const w of weeklyUsage(openDb(settings.databasePath), { weeks: Number(str(a, "weeks") ?? 8) })) {
        const src = Object.entries(w.bySource).map(([k, v]) => `${k} ${v}`).join(", ") || "-";
        const down = w.downShare === null ? "-" : `${Math.round(w.downShare * 100)}%`;
        out(`${w.week}: ${w.activeUsers} foydalanuvchi, ${w.questions} savol (${src}), yomon baho ${down}, $${w.costUsd.toFixed(2)}${w.costPerUser === null ? "" : ` ($${w.costPerUser.toFixed(2)}/kishi)`}`);
    }
    return 0;
}

const n2 = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replaceAll(",", " ");

async function cmdEval(a: CliArgs, settings: Settings, out: (s: string) => void): Promise<number> {
    const base = loadRules();
    const agent = str(a, "agent");
    if (agent) return cmdAgentEval(agent, base, settings, a.options.yes === true, out);
    let cases: Case[] = parseCases(parseYamlFile(join(configDir(), "modules", "assistant", "eval.yaml")));
    const only = str(a, "only");
    if (only) cases = cases.slice(Number(only) - 1, Number(only));
    const models = (str(a, "models") ?? base.model).split(",").map((m) => m.trim()).filter(Boolean);
    const unknown = models.filter((m) => !(m in PRICES));
    if (unknown.length) {
        out(`Narxi noma'lum model: ${unknown.join(", ")}. Ma'lumlari: ${Object.keys(PRICES).join(", ")}`);
        return 1;
    }
    const effort = str(a, "effort");
    if (effort && !EFFORTS.includes(effort as Effort)) throw new HubError(`--effort ${EFFORTS.join(" | ")}`, "usage");
    if (a.options.yes !== true) {
        const lo = models.reduce((s, m) => s + cases.length * USD_PER_CASE[0] * PRICES[m][1] / 10, 0);
        const hi = models.reduce((s, m) => s + cases.length * USD_PER_CASE[1] * PRICES[m][1] / 10, 0);
        out(`${cases.length} ta savol x ${models.length} ta model (${models.join(", ")}) haqiqiy Claude API'ga yuboriladi, taxminan $${lo.toFixed(2)}-${hi.toFixed(2)}.`);
        out("Ishga tushirish: hub assistant eval --yes [--models ...]");
        return 0;
    }
    const modules = await load();
    await initDb(settings.databasePath, modules);
    const perms = modules.flatMap((m) => (m.permissions ?? []).map(([p]) => p));
    const ro = new ReadOnlyDB(readonlyPath(settings.databasePath), collect(modules, perms).views.map((v) => v.name), base.maxRows, base.queryTimeoutS);
    const orgNames = defaultOrgNames();
    const orgList = orgNames.map((n) => `'${n.replaceAll("'", "''")}'`).join(", ") || "organizatsiya";
    const stamp = nowLocal().slice(0, 16);
    const report = [`# AI eval ${stamp}`, ""];
    const table: [string, number, number, number, number][] = [];
    for (const model of models) {
        const rules: AssistantRules = { ...base, model, effort: (effort as Effort) ?? base.effort };
        const results: Result[] = [];
        const started = performance.now();
        report.push(`## ${model} (effort ${rules.effort})`, "");
        out(`== ${model}, effort ${rules.effort}`);
        try {
            for (const [i, c] of cases.entries()) {
                const t0 = performance.now();
                const got = c.checkSql ? await ro.run(c.checkSql.replaceAll("{orgs}", orgList)) : null;
                const expected = (got?.rows[0] ?? []).filter((v): v is number => typeof v === "number");
                const f = fill({ question: c.question, page: c.page, selection: c.selection, expect: c.expect }, expected);
                const caseRules = c.companyMemory ? { ...rules, prompt: `${rules.prompt}${companyBlock(c.companyMemory)}` } : rules;
                const res = await askAll(settings, caseRules, f.question, { focus: { page: f.page, selection: f.selection }, web: c.web, code: c.code, clarify: c.clarify, orgChosen: c.orgChosen });
                const problems = judge(f.expect, { status: res.status, answer: res.plain, steps: res.steps });
                const r: Result = { case: c, expected, missing: c.checkNumbers ? missing(expected, numbersIn(res.plain), c.tolerance) : [], problems, answer: res.plain, status: res.status, costUsd: res.costUsd, steps: res.steps.length };
                results.push(r);
                const secs = Math.round((performance.now() - t0) / 1000);
                out(`${isOk(r) ? "OK  " : "XATO"} ${i + 1}. ${c.question}  ($${r.costUsd.toFixed(4)}, ${r.steps} so'rov, ${secs} s)`);
                if (!isOk(r)) out(`     kutilgan: ${expected.map(n2).join(", ") || "-"}; topilmadi: ${r.missing.map(n2).join(", ") || "-"}; holat: ${r.status}${r.problems.length ? `; shart: ${r.problems.join("; ")}` : ""}`);
                report.push(`### ${i + 1}. ${c.question}`, "", `${isOk(r) ? "OK" : "XATO"} - $${r.costUsd.toFixed(4)}, ${r.steps} so'rov, ${secs} s` + (r.missing.length ? `; topilmadi: ${r.missing.map(n2).join(", ")}` : "") + (r.problems.length ? `; shart: ${r.problems.join("; ")}` : ""), "", r.answer, "");
            }
        } catch (exc) {
            if (!(exc instanceof HubError)) throw exc;
            out(`Xato (${model}): ${exc.message}`);
            report.push(`Xato: ${exc.message}`, "");
        }
        const total = summary(results);
        table.push([model, total.passed, total.cases, total.costUsd, (performance.now() - started) / 1000]);
    }
    const file = join(settings.reportsDir, `ai_eval_${nowLocal().slice(0, 19).replace(/[-: ]/g, "").replace(/^(\d{8})/, "$1_")}.md`);
    mkdirSync(settings.reportsDir, { recursive: true });
    writeFileSync(file, report.join("\n"), "utf8");
    out("");
    for (const [model, ok, n, cost, secs] of table) out(`${model.padEnd(20)} ${ok}/${n} to'g'ri   $${cost.toFixed(4)}   ${Math.round(secs)} s`);
    out(`Javoblar: ${file}`);
    return table.every(([, ok, n]) => ok === n) ? 0 : 1;
}

export function commands(): CliCommand[] {
    const assistant: CliCommand = {
        name: "assistant",
        help: "AI yordamchi: ask \"savol\" [--chat N] [--locale ru] | usage | weekly [--weeks 8] | bad [--days 30] [--draft] | eval [--yes] [--only N] [--models a,b] [--effort e] [--agent id]",
        usage: 'hub assistant ask "savol" [--chat N] [--locale uz-Cyrl|ru] | hub assistant usage | hub assistant eval [--yes] [--only N] [--models a,b] [--effort e]',
        spec: { values: ["chat", "locale", "only", "models", "effort", "agent", "days", "weeks"], flags: ["yes", "draft", "web", "code"] },
        run: (a, s, io: CliIo) => {
            const out = io.out;
            const action = a.positional[0];
            if (action === "ask") return cmdAsk(a, s, out);
            if (action === "usage") return cmdUsage(s, out);
            if (action === "eval") return cmdEval(a, s, out);
            if (action === "bad") return cmdBad(a, s, out);
            if (action === "weekly") return cmdWeekly(a, s, out);
            throw new HubError("hub assistant ask | usage | weekly | bad | eval", "usage");
        },
    };
    return [assistant, telegramCommand()];
}
