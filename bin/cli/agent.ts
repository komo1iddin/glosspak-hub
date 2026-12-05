import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { askedQuestions, badRuns, collectAgents, lastSuccess, loadAgentsConfig, recentRuns, runAgent, runEval } from "@/server/core/agents";
import { initDb, openDb } from "@/server/core/db";
import { EXIT } from "@/server/core/jobs";
import { ClaudeLLM, costUsd, MAX_TOKENS } from "@/server/core/llm";
import type { CliArgs, CliCommand, ModuleManifest } from "@/server/core/registry";
import type { Settings } from "@/server/core/settings";

import { UsageError } from "./args";
import type { Io } from "./user";

export function agentCommand(io: Io, modules: ModuleManifest[]): CliCommand {
    return {
        name: "agent",
        help: "fon agentlari: list | run <id> | eval <id> (eval pullik) | feedback <id> [--export] | questions <id>",
        usage: "hub agent list | run <id> | eval <id> | feedback <id> [--export] | questions <id>",
        spec: { flags: ["export"] },
        run: async (a: CliArgs, s: Settings) => {
            const [sub, id] = a.positional;
            const config = loadAgentsConfig();
            const defs = collectAgents(modules);
            if (sub === "list" || !sub) {
                await initDb(s.databasePath, modules);
                const db = openDb(s.databasePath);
                for (const d of defs) {
                    const c = config.find((x) => x.id === d.id);
                    const when = c ? (c.everyDays ? `har ${c.everyDays} kunda` : `kunlar ${c.weekdays?.join(",") ?? "har kun"}`) + ` ${c.time}` : "sozlanmagan";
                    io.out(`${d.id.padEnd(16)} ${c?.enabled ? "yoqilgan" : "o'chiq   "}  ${when}  oxirgi: ${lastSuccess(db, d.id) ?? "-"}`);
                    for (const r of recentRuns(db, d.id, 3)) io.out(`    #${r.id} ${r.started_at} ${r.status} ${r.reason || r.brief_status || ""}`);
                }
                return EXIT.OK;
            }
            if (!id || !defs.some((d) => d.id === id)) throw new UsageError(`agent nomi kerak: ${defs.map((d) => d.id).join(", ")}`);
            if (sub === "run") {
                await initDb(s.databasePath, modules);
                const db = openDb(s.databasePath);
                const r = await runAgent(db, s, modules, id, { trigger: "manual", requestedBy: "cli", config });
                io.out(`#${r.id} ${r.status}${r.reason ? ` (${r.reason})` : ""}; izoh: ${r.briefStatus || "-"}; narx $${r.costUsd.toFixed(4)}`);
                return r.status === "error" ? EXIT.FAIL : EXIT.OK;
            }
            if (sub === "eval") {
                const c = config.find((x) => x.id === id);
                if (!s.anthropicApiKey) throw new UsageError("ANTHROPIC_API_KEY yo'q");
                const llm = new ClaudeLLM(s.anthropicApiKey, { model: c?.model ?? "claude-haiku-5-5", effort: c?.effort ?? "low", maxTokens: Math.min(MAX_TOKENS, 4000) });
                const results = await runEval(id, llm, costUsd, defs.find((d) => d.id === id)?.brief);
                for (const r of results) io.out(`${r.ok ? "OK  " : "XATO"} ${r.name}${r.problems.length ? `: ${r.problems.join("; ")}` : ""}`);
                const passed = results.filter((r) => r.ok).length;
                io.out(`${passed}/${results.length} o'tdi, narx $${results.reduce((x, r) => x + r.costUsd, 0).toFixed(4)}`);
                return passed === results.length ? EXIT.OK : EXIT.FAIL;
            }
            if (sub === "feedback") {
                await initDb(s.databasePath, modules);
                const bad = badRuns(openDb(s.databasePath), id);
                if (!bad.length) io.out("Foydasiz baholangan izoh yo'q.");
                for (const b of bad) io.out(`#${b.runId} ${b.startedAt} ${b.user}: ${[...b.reasons, b.comment].filter(Boolean).join("; ") || "-"}`);
                if (a.options.export === true && bad.length) {
                    mkdirSync(s.reportsDir, { recursive: true });
                    const file = join(s.reportsDir, `${id}_eval_qoralama.json`);
                    const cases = bad.map((b) => ({ name: `#${b.runId}: ${[...b.reasons, b.comment].filter(Boolean).join("; ")}`, input: b.input, findings: b.findings, must: [], max_items: 10, model_brief: b.brief }));
                    writeFileSync(file, `${JSON.stringify({ cases }, null, 2)}
`, "utf8");
                    io.out(`Qoralama: ${file} — must/must_not ni to'ldirib config/agents/${id}.eval.yaml ga qo'shing.`);
                }
                return EXIT.OK;
            }
            if (sub === "questions") {
                await initDb(s.databasePath, modules);
                const list = askedQuestions(openDb(s.databasePath), id);
                if (!list.length) io.out("Oxirgi 90 kunda erkin yozilgan savol yo'q.");
                for (const q of list) io.out(`${String(q.count).padStart(3)}x  ${q.last.slice(0, 10)}  ${q.text.replace(/\s+/g, " ").slice(0, 160)}`);
                return EXIT.OK;
            }
            throw new UsageError("hub agent list | run <id> | eval <id> | feedback <id> [--export] | questions <id>");
        },
    };
}
