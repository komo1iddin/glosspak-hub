import "server-only";

import { writeFileSync } from "node:fs";

import { collect } from "@/server/core/agentTools";
import { agentChatScope, collectAgents, dynamicPrompt, lastFindings, loadStarters, startersEvalPath, textHash } from "@/server/core/agents";
import type { Session } from "@/server/core/auth";
import { nowLocal } from "@/server/core/dates";
import { initDb, openDb } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { ClaudeLLM } from "@/server/core/llm";
import { readonlyPath, ReadOnlyDB } from "@/server/core/readonly";
import { load } from "@/server/core/registry";
import { defaultOrgNames, type Settings } from "@/server/core/settings";
import { resolve as resolveOrgs } from "@/server/modules/base";

import { missing, numbersIn } from "./evals";
import { llmSettings, type AssistantRules } from "./rules";
import { ask } from "./service";

const MAX_LINES = 8;
type Case = { key: string; question: string; hash: string; checkSql: string | null; tolerance: number };

export async function cmdAgentEval(id: string, rules: AssistantRules, settings: Settings, yes: boolean, out: (s: string) => void): Promise<number> {
    const modules = await load();
    await initDb(settings.databasePath, modules);
    const db = openDb(settings.databasePath);
    const perms = modules.flatMap((m) => (m.permissions ?? []).map(([p]) => p));
    const session: Session = { login: "eval", name: "eval", locale: "uz-Cyrl", grants: perms, scope: null };
    const def = collectAgents(modules).find((d) => d.id === id);
    const file = loadStarters(id);
    const scope = agentChatScope(db, session, modules, id);
    if (!def?.chat || !file || !scope) throw new HubError(`${id}: agent suhbati, config/agents/${id}.chat.md yoki ${id}.starters.yaml yo'q`, "usage");
    const cases: Case[] = file.starters.map((s) => ({ key: s.id, question: s.prompt["uz-Cyrl"], hash: textHash(s.prompt["uz-Cyrl"]), checkSql: s.checkSql, tolerance: s.tolerance }));
    const ro = new ReadOnlyDB(readonlyPath(settings.databasePath), collect(modules, perms).views.map((v) => v.name), rules.maxRows, rules.queryTimeoutS);
    const found = def.chat.dynamic?.(lastFindings(db, id), db) ?? [];
    for (const d of file.dynamic) {
        let v = found.find((f) => f.template === d.template);
        if (!v && d.sampleSql) {
            const row = (await ro.run(d.sampleSql)).rows[0];
            if (row?.[0] != null) v = { template: d.template, values: { code: String(row[0]), name: String(row[1] ?? row[0]) } };
        }
        if (!v) {
            out(`--   dyn:${d.template}: oxirgi natijada mos topilma yo'q${d.sampleSql ? ", namuna ham bo'sh" : ""}, tekshirilmadi`);
            continue;
        }
        cases.push({ key: `dyn:${d.template}`, question: dynamicPrompt(d.template, "uz-Cyrl", v.values), hash: textHash(dynamicPrompt(d.template)), checkSql: d.checkSql?.replaceAll("{code}", v.values.code.replaceAll("'", "''")) ?? null, tolerance: d.tolerance });
    }
    if (!yes) {
        out(`${cases.length} ta savol ${rules.model} bilan haqiqiy Claude API'ga yuboriladi (taxminan $${(cases.length * 0.05).toFixed(2)}-${(cases.length * 0.15).toFixed(2)}).`);
        out(`Ishga tushirish: hub assistant eval --agent ${id} --yes`);
        return 0;
    }
    const names = defaultOrgNames();
    const [orgs] = resolveOrgs(db, names);
    const passed: Record<string, { hash: string; costUsd: number }> = {};
    const failed: Record<string, string> = {};
    let total = 0;
    for (const c of cases) {
        const expected = c.checkSql ? ((await ro.run(c.checkSql)).rows[0] ?? []).filter((v): v is number => typeof v === "number") : [];
        const res = await ask(db, {
            dbPath: readonlyPath(settings.databasePath), rules, kit: collect(modules, perms), llm: new ClaudeLLM(settings.anthropicApiKey, llmSettings(rules)),
            question: c.question, locale: "uz-Cyrl", orgNames: names.length ? names : null, orgs, perms, agent: scope,
        });
        total += res.costUsd;
        const lines = res.plain.split("\n").filter((l) => l.trim() && !l.trim().startsWith("|")).length;
        const lost = missing(expected, numbersIn(res.plain), c.tolerance);
        const why = res.status !== "ok" ? `holat ${res.status}` : lost.length ? `topilmadi: ${lost.join(", ")}` : lines > MAX_LINES ? `${lines} qator` : "";
        if (why) failed[c.key] = why;
        else passed[c.key] = { hash: c.hash, costUsd: Number(res.costUsd.toFixed(4)) };
        out(`${why ? "XATO" : "OK  "} ${c.key}: ${c.question}  ($${res.costUsd.toFixed(4)})${why ? `\n     ${why}` : ""}`);
        out(res.plain.split("\n").map((l) => `     | ${l}`).join("\n"));
    }
    writeFileSync(startersEvalPath(id), `${JSON.stringify({ at: nowLocal(), model: rules.model, passed, failed }, null, 2)}\n`, "utf8");
    out(`${Object.keys(passed).length}/${cases.length} o'tdi, narx $${total.toFixed(4)}. Natija: ${startersEvalPath(id)}`);
    return Object.keys(failed).length ? 1 : 0;
}
