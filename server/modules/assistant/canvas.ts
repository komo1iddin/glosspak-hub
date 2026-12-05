import "server-only";

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { ToolSpec } from "@/server/core/llm";
import { QueryError, type QueryResult, type ReadOnlyDB } from "@/server/core/readonly";

import { chatDocumentsDir, LINK_NOTE, slug, type Documents } from "./documents";
import { ToolError } from "./loop";

export const DASHBOARD_TOOL = "make_dashboard";
export const MAX_BLOCKS = 8;
export const MAX_KPI = 5;
export const MAX_SERIES = 3;
export const BLOCK_TYPES = ["insight", "kpi", "bar", "hbar", "line", "donut", "table"] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];
export const TONES = ["", "info", "warning", "success"] as const;
export type Tone = (typeof TONES)[number];
export type Reference = { value: number; label: string };

export const DASHBOARD_NAME = /^[A-Za-z0-9_-]{1,60}-[0-9a-f]{8}\.dashboard\.json$/;
export const REPORT_NAME = /^[A-Za-z0-9_-]{1,60}-[0-9a-f]{8}\.report\.html$/;
export type ReportQuery = { name: string; sql: string };

export type DashboardBlock = { type: BlockType; title: string; sql: string; note?: string; ref?: Reference | null; tone?: Tone };
export type Dashboard = { title: string; notes: string[]; blocks: DashboardBlock[] };
export type BlockData = { type: BlockType; title: string; note?: string; ref?: Reference | null; tone?: Tone } & ({ columns: string[]; rows: (string | number | null)[][]; truncated: boolean } | { error: string });
export type DashboardData = { title: string; notes: string[]; blocks: BlockData[] };

export const DASHBOARD_SPEC: ToolSpec = {
    name: DASHBOARD_TOOL,
    description:
        "Build a dashboard the reader opens in a side panel (or full screen) next to the chat. Use it for a quick plain " +
        "overview or statistics made of standard blocks. If the reader asks to SEE or UNDERSTAND something visually ('show me " +
        "visually', 'why exactly these', an analysis or report), use make_report instead. It must ANSWER A QUESTION and justify a decision: " +
        "start with an 'insight' block that states the conclusion with its numbers, then the evidence, then the action list. " +
        "Each data block is one read-only SQL SELECT over the same views as sql_query; the app draws it, you never write HTML. " +
        "Column rules (name columns in the reader's language with AS; the first column is the label, the rest are numbers): " +
        "'insight' = NO sql (use empty string): title = the headline, note = 1-3 sentences with the concrete numbers and the reason, " +
        "tone = info | warning | success; " +
        "'kpi' = ONE row, 1-5 numeric columns, each column one figure (column name = its caption); " +
        "'hbar' = ranking, rows of (label, number), 3-20 rows ordered by the number, USE IT whenever labels are long (product, customer names); " +
        "'bar' = rows of (label, number [, second number drawn as a line]), at most 14 short labels (months, categories); " +
        `'line' = trend, rows of (date or month, 1-${MAX_SERIES} numeric columns) in time order; ` +
        "'donut' = share, rows of (label, number), 2-7 rows; " +
        "'table' = the detail or action list: only the columns the reader needs (4-8), a short status column with few distinct " +
        "values is shown as a badge, most important rows first, name the product by one column only. " +
        "Every data block gets 'note': one short line saying what to look at (e.g. 'the line is the 45-day supplier lead time: bars left of it cannot wait'). " +
        "'ref' draws a threshold on bar, hbar or line charts as 'value | label' (in the same unit as the chart); empty string for none. " +
        "Prove the conclusion: compute the comparison in SQL (stock days vs lead time, this month vs last, share of total) " +
        `so the chart shows WHY, not just a list. At most ${MAX_BLOCKS} blocks, typical order: insight, kpi, 1-3 charts, table, ` +
        "insight with the action. You do not see the rows: check each query with sql_query first (with a LIMIT), then call this. " +
        "The result gives the link: put it into your answer as a Markdown link on its own line, e.g. " +
        "[Sotuv paneli](/api/assistant/documents/12/Sotuv_paneli-1a2b3c4d.dashboard.json), then ONE or TWO lines with the conclusion.",
    inputSchema: {
        type: "object",
        properties: {
            title: { type: "string", description: "dashboard title in the reader's language: the question it answers" },
            notes: { type: "string", description: "one or two lines: period, source and how the numbers are counted; empty string for none" },
            blocks: {
                type: "array",
                description: `1 to ${MAX_BLOCKS} blocks`,
                items: {
                    type: "object",
                    properties: {
                        type: { type: "string", enum: [...BLOCK_TYPES] },
                        title: { type: "string", description: "block title in the reader's language (insight: the headline)" },
                        sql: { type: "string", description: "the SELECT statement of this block; empty string for insight" },
                        note: { type: "string", description: "insight: the explanation; other blocks: one short line on how to read it; empty string for none" },
                        ref: { type: "string", description: "threshold line 'value | label' for bar, hbar, line; empty string for none" },
                        tone: { type: "string", enum: [...TONES], description: "insight only: info, warning (needs action) or success; empty string otherwise" },
                    },
                    required: ["type", "title", "sql", "note", "ref", "tone"],
                    additionalProperties: false,
                },
            },
        },
        required: ["title", "notes", "blocks"],
        additionalProperties: false,
    },
    strict: true,
};

const isNumber = (v: unknown) => typeof v === "number" && Number.isFinite(v);

export function checkShape(type: BlockType, name: string, res: QueryResult): void {
    const numeric = (from: number) => res.rows.every((r) => r.slice(from).every((v) => v === null || isNumber(v)));
    const fail = (why: string): never => {
        throw new ToolError(`'${name}' bloki (${type}): ${why}`);
    };
    if (!res.rows.length && type !== "table") fail("so'rov bo'sh natija qaytardi: shartni tekshiring");
    if (type === "kpi") {
        if (res.rows.length !== 1) fail(`aynan 1 qator kerak, ${res.rows.length} keldi`);
        if (res.columns.length > MAX_KPI) fail(`ko'pi bilan ${MAX_KPI} ta son ustuni`);
        if (!numeric(0)) fail("hamma ustun son bo'lishi kerak");
    } else if (type === "bar") {
        if (res.columns.length < 2 || res.columns.length > 3) fail("ustunlar: yorliq, son va ixtiyoriy ikkinchi son (chiziq)");
        if (!numeric(1)) fail("1-ustundan keyingilari son bo'lishi kerak");
        if (res.rows.length > 14) fail(`${res.rows.length} ta ustun juda ko'p: 'hbar' ishlating yoki LIMIT qo'ying`);
    } else if (type === "hbar") {
        if (res.columns.length !== 2) fail("aynan 2 ustun: yorliq va son");
        if (!numeric(1)) fail("2-ustun son bo'lishi kerak");
        if (res.rows.length > 20) fail(`ko'pi bilan 20 qator, ${res.rows.length} keldi: LIMIT qo'ying`);
    } else if (type === "donut") {
        if (res.columns.length !== 2) fail("aynan 2 ustun: yorliq va son");
        if (!numeric(1) || res.rows.some((r) => Number(r[1]) < 0)) fail("2-ustun manfiy bo'lmagan son bo'lishi kerak");
        if (res.rows.length < 2 || res.rows.length > 7) fail(`2-7 qator kerak, ${res.rows.length} keldi (qolganini 'Boshqalar' qatoriga yig'ing)`);
    } else if (type === "line") {
        if (res.columns.length < 2 || res.columns.length > 1 + MAX_SERIES) fail(`ustunlar: yorliq va 1-${MAX_SERIES} ta son`);
        if (!numeric(1)) fail("1-ustundan keyingilari son bo'lishi kerak");
    }
}

function parseRef(docs: Documents, raw: unknown, type: BlockType, name: string): Reference | null {
    const src = String(raw ?? "").trim();
    if (!src) return null;
    if (!["bar", "hbar", "line"].includes(type)) throw new ToolError(`'${name}' bloki: 'ref' faqat bar, hbar va line uchun`);
    const [v, ...rest] = src.split("|");
    const value = Number(v.trim().replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(value)) throw new ToolError(`'${name}' bloki: 'ref' "son | yozuv" ko'rinishida bo'lsin, masalan "45 | Muddat"`);
    return { value, label: docs.mask.unmask(rest.join("|").trim()).slice(0, 40) };
}

const text = (docs: Documents, raw: unknown, max: number) => docs.mask.unmask(String(raw ?? "").trim()).slice(0, max);

export async function makeDashboard(docs: Documents, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const specs = Array.isArray(args.blocks) ? (args.blocks as Record<string, unknown>[]) : [];
    if (!specs.length) throw new ToolError("Kamida bitta blok (blocks) kerak");
    if (specs.length > MAX_BLOCKS) throw new ToolError(`Ko'pi bilan ${MAX_BLOCKS} ta blok`);
    const title = text(docs, args.title, 120) || "Dashboard";
    const blocks: DashboardBlock[] = [];
    const summary: Record<string, unknown>[] = [];
    for (const [n, spec] of specs.entries()) {
        const type = String(spec.type) as BlockType;
        if (!BLOCK_TYPES.includes(type)) throw new ToolError(`${n + 1}-blok: noma'lum tur '${String(spec.type)}' (${BLOCK_TYPES.join(", ")})`);
        const name = text(docs, spec.title, 120) || `Blok ${n + 1}`;
        const note = text(docs, spec.note, 400);
        const tone = (TONES as readonly string[]).includes(String(spec.tone)) ? (String(spec.tone) as Tone) : "";
        if (type === "insight") {
            if (note.length < 20) throw new ToolError(`'${name}' xulosa bloki: 'note' ga raqamlar bilan 1-3 jumla yozing`);
            blocks.push({ type, title: name, sql: "", note, ref: null, tone });
            summary.push({ type, title: name });
            continue;
        }
        const ref = parseRef(docs, spec.ref, type, name);
        const sql = docs.mask.unmask(String(spec.sql ?? ""));
        let res: QueryResult;
        try {
            res = await docs.db.run(sql);
        } catch (exc) {
            if (exc instanceof QueryError) throw new ToolError(`'${name}' bloki: ${exc.message}`);
            throw exc;
        }
        checkShape(type, name, res);
        blocks.push({ type, title: name, sql, note, ref });
        summary.push({ type, title: name, rows: res.rows.length, columns: res.columns, ...(res.truncated ? { truncated: true } : {}) });
    }
    const notes = String(args.notes ?? "")
        .split(/\r?\n/)
        .map((l) => docs.mask.unmask(l.trim()))
        .filter(Boolean)
        .slice(0, 3);
    const dashboard: Dashboard = { title, notes, blocks };
    return { file: save(docs, title, "dashboard.json", JSON.stringify(dashboard)), title, blocks: summary, note: LINK_NOTE };
}

export function save(docs: Pick<Documents, "dir" | "url">, title: string, ext: "dashboard.json" | "report.html", body: string): string {
    mkdirSync(docs.dir, { recursive: true });
    const file = `${slug(title)}-${randomBytes(4).toString("hex")}.${ext}`;
    writeFileSync(join(docs.dir, file), body, "utf8");
    return `${docs.url}/${file}`;
}

export function readCanvas(databasePath: string, chatId: number, name: string): { kind: "dashboard"; dashboard: Dashboard } | { kind: "report"; html: string; queries: ReportQuery[] } | null {
    const dash = DASHBOARD_NAME.test(name);
    if (!dash && !REPORT_NAME.test(name)) return null;
    const path = join(chatDocumentsDir(databasePath, chatId), name);
    if (!existsSync(path)) return null;
    const raw = readFileSync(path, "utf8");
    if (!dash) {
        let queries: ReportQuery[] = [];
        try {
            queries = (JSON.parse(readFileSync(path.replace(/\.html$/, ".json"), "utf8")) as { queries?: ReportQuery[] }).queries ?? [];
        } catch {
        }
        return { kind: "report", html: raw, queries };
    }
    try {
        const d = JSON.parse(raw) as Dashboard;
        return Array.isArray(d.blocks) ? { kind: "dashboard", dashboard: d } : null;
    } catch {
        return null;
    }
}

export async function runDashboard(d: Dashboard, db: ReadOnlyDB): Promise<DashboardData> {
    const blocks = await Promise.all(
        d.blocks.map(async (b): Promise<BlockData> => {
            const meta = { note: b.note ?? "", ref: b.ref ?? null, tone: b.tone ?? "" };
            if (b.type === "insight") return { type: b.type, title: b.title, ...meta, columns: [], rows: [], truncated: false };
            try {
                const res = await db.run(b.sql);
                return { type: b.type, title: b.title, ...meta, columns: res.columns, rows: res.rows, truncated: res.truncated };
            } catch (exc) {
                return { type: b.type, title: b.title, ...meta, error: exc instanceof QueryError ? exc.message : "error" };
            }
        }),
    );
    return { title: d.title, notes: d.notes, blocks };
}

