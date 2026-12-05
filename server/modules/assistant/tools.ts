import "server-only";

import { isToolDocument, toolSpec, type AgentKit } from "@/server/core/agentTools";
import type { ToolSpec } from "@/server/core/llm";
import { resultData, type ReadOnlyDB } from "@/server/core/readonly";
import { canSeeMargin, redactMargin } from "@/server/core/auth/margin";
import type { ToolContext } from "@/server/core/registry";

import { CHART_SPEC, CHART_TOOL, makeChart } from "./telegram/chart";
import { DASHBOARD_SPEC, DASHBOARD_TOOL, makeDashboard } from "./canvas";
import { makeReport, REPORT_SPEC, REPORT_TOOL } from "./report";
import { DOC_SPEC, DOC_TOOL, LINK_NOTE, makeExcel, saveDocument, type Documents } from "./documents";
import type { ToolFn } from "./loop";
import type { Masker } from "./mask";
import { memoryTools, type MemoryScope } from "./memory";

export const SQL_SPEC: ToolSpec = {
    name: "sql_query",
    description:
        "Run one read-only SQLite SELECT (or WITH ... SELECT) over the views described in the system prompt and " +
        "get the rows back as JSON (columns + rows). Only those views exist for you; other tables are refused. " +
        "Aggregate in SQL (GROUP BY, SUM, ORDER BY ... LIMIT) - at most a few hundred rows come back. " +
        "Months are 'YYYY-MM-DD' text (first day): use oy >= '2026-01-01', strftime('%Y-%m', oy), date(oy, '-1 month'). " +
        "On an error you get the message: fix the query and try again.",
    inputSchema: {
        type: "object",
        properties: { sql: { type: "string", description: "the SELECT statement" } },
        required: ["sql"],
        additionalProperties: false,
    },
    strict: true,
};

export function build(kit: AgentKit, db: ReadOnlyDB, ctx: ToolContext, masker: Masker, docs?: Documents | null, canvas = true, memory: MemoryScope = null): [ToolSpec[], Record<string, ToolFn>] {
    const [memSpecs, memFns] = memoryTools(ctx.db, memory);
    const sql = kit.views.length > 0;
    const specs: ToolSpec[] = sql ? [SQL_SPEC, ...memSpecs] : [...memSpecs];
    const fns: Record<string, ToolFn> = sql ? { sql_query: async (args) => masker.data(resultData(await db.run(String(args.sql ?? "")))), ...memFns } : { ...memFns };
    const shown = canSeeMargin([...(ctx.perms ?? [])]) ? <T,>(v: T) => v : redactMargin;
    for (const t of kit.tools) {
        specs.push(toolSpec(t));
        fns[t.name] = async (args) => {
            const out = await t.run(ctx, args);
            if (!isToolDocument(out)) return masker.data(shown(out));
            if (!docs) return masker.data({ ...out.result, file: null, note: "Files cannot be saved here (no chat); describe the result instead." });
            return masker.data({ ...out.result, title: out.title, file: saveDocument(docs, out.title, out.bytes), note: LINK_NOTE });
        };
    }
    if (docs && sql) {
        specs.push(DOC_SPEC);
        fns[DOC_TOOL] = (args) => makeExcel(docs, args);
        if (canvas) {
            specs.push(DASHBOARD_SPEC, REPORT_SPEC);
            fns[DASHBOARD_TOOL] = (args) => makeDashboard(docs, args);
            fns[REPORT_TOOL] = (args) => makeReport(docs, args);
        } else {
            specs.push(CHART_SPEC);
            fns[CHART_TOOL] = (args) => makeChart(docs, args);
        }
    }
    return [specs, fns];
}
