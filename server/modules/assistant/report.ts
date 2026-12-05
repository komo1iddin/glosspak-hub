import "server-only";

import chartJs from "../../vendor/chartjs.umd.min.js?raw";
import { writeFileSync } from "node:fs";

import type { ToolSpec } from "@/server/core/llm";
import { QueryError, type Cell, type ReadOnlyDB } from "@/server/core/readonly";

import { save, type ReportQuery } from "./canvas";
import type { Documents } from "./documents";
import { LINK_NOTE } from "./documents";
import { KIT_CSS, KIT_JS } from "./reportKit";
import { ToolError } from "./loop";

export const REPORT_TOOL = "make_report";
export const MAX_REPORT = 400_000;
export const MAX_QUERIES = 8;
export const MAX_ROWS = 2000;
const QUERY_NAME = /^[a-z][a-z0-9_]{0,30}$/;

export const REPORT_SPEC: ToolSpec = {
    name: REPORT_TOOL,
    description:
        "Interactive artifact: a full HTML page with its own JS, drawn in a sandboxed panel. This is the DEFAULT whenever the reader " +
        "asks to SEE or UNDERSTAND something visually: 'show me visually', 'explain with charts', a report, an analysis, an " +
        "artifact, 'why exactly these'. It gives a designed story: a headline conclusion, several linked charts, tabs or " +
        "filters, scenario switches, annotated visuals, a ranked action list. Use make_dashboard only for a quick plain " +
        "overview made of standard blocks when the reader did not ask for an explanation. " +
        "NEVER type numbers into the HTML: give 'queries' (read-only SQL SELECTs, same views as sql_query, columns named in the " +
        "reader's language with AS) and read them live in the page: HUB.data.<name> is an ARRAY OF OBJECTS keyed by column " +
        "name (real customer names, up to 2000 rows each); HUB.columns.<name> lists the column names; HUB.errors.<name> is set " +
        "if a query fails. Query names: lowercase letters, digits, _ (e.g. stock, monthly). " +
        "Available in the page without importing anything: Chart.js 4 (global Chart), and HUB: " +
        "HUB.chart(canvasElement, chartJsConfig) draws a Chart.js chart in app colors (no animation; wrap the canvas in a div with " +
        "class hub-chart); HUB.fmt.int(n), HUB.fmt.num(n) (1 decimal), HUB.fmt.pct(ratio), HUB.fmt.date('YYYY-MM-DD'); " +
        "HUB.sum(rows, key); HUB.colors (chart palette); HUB.theme ('light' or 'dark'). " +
        "Ready CSS (already in the page, uses the app palette and dark mode): .hub-page (padding and max width), .hub-grid " +
        "(responsive columns), .hub-card, .hub-kpi with .hub-label, .hub-value, .hub-hint, .hub-badge with .hub-ok, .hub-warn, " +
        ".hub-bad, .hub-muted, .hub-chart (280px high chart box), .hub-bar (progress: <div class=hub-bar><i style='width:40%'></i></div>), " +
        "plain tables are styled. Build the DOM with JS from HUB.data (document.getElementById, createElement, innerHTML with " +
        "escaped text). Make it answer ONE question: headline conclusion first, then evidence, then the action list. " +
        "Inline CSS/JS only: no external files, no network, no forms, no images except data: URIs, at most 400 KB. " +
        "The result gives the link: put it into your answer as a Markdown link on its own line, e.g. " +
        "[Hisobot](/api/assistant/documents/12/Hisobot-1a2b3c4d.report.html), then one or two lines with the conclusion.",
    inputSchema: {
        type: "object",
        properties: {
            title: { type: "string", description: "report title in the reader's language" },
            queries: {
                type: "array",
                description: `0 to ${MAX_QUERIES} live data queries`,
                items: {
                    type: "object",
                    properties: {
                        name: { type: "string", description: "identifier used as HUB.data.<name>: lowercase letters, digits, _" },
                        sql: { type: "string", description: "the SELECT statement" },
                    },
                    required: ["name", "sql"],
                    additionalProperties: false,
                },
            },
            html: { type: "string", description: "the full HTML document (inline CSS and JS reading HUB.data)" },
        },
        required: ["title", "queries", "html"],
        additionalProperties: false,
    },
    strict: true,
};

const EXTERNAL = /<(?:script|link|img|iframe|source|video|audio|embed|object)\b[^>]*\b(?:src|href|data)\s*=\s*["']?\s*(?:https?:)?\/\//i;

export async function makeReport(docs: Documents, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const title = docs.mask.unmask(String(args.title ?? "").trim()).slice(0, 120) || "Hisobot";
    const html = docs.mask.unmask(String(args.html ?? ""));
    if (!html.trim()) throw new ToolError("html bo'sh");
    if (Buffer.byteLength(html) > MAX_REPORT) throw new ToolError(`HTML ${MAX_REPORT / 1000} KB dan oshmasin`);
    if (EXTERNAL.test(html)) throw new ToolError("Tashqi fayl yoki manzil yo'q: hamma narsa shu HTML ichida (inline CSS, SVG, JS, data: rasm)");
    const given = Array.isArray(args.queries) ? (args.queries as Record<string, unknown>[]) : [];
    if (given.length > MAX_QUERIES) throw new ToolError(`Ko'pi bilan ${MAX_QUERIES} ta so'rov`);
    const queries: ReportQuery[] = [];
    const summary: Record<string, unknown>[] = [];
    for (const q of given) {
        const name = String(q.name ?? "");
        if (!QUERY_NAME.test(name) || queries.some((x) => x.name === name)) throw new ToolError(`so'rov nomi '${name}': kichik lotin harf, raqam va _ (noyob), masalan stock`);
        const sql = docs.mask.unmask(String(q.sql ?? ""));
        try {
            const res = await docs.db.run(sql);
            summary.push({ name, rows: res.rows.length, columns: res.columns, ...(res.truncated ? { truncated: true } : {}) });
        } catch (exc) {
            if (exc instanceof QueryError) throw new ToolError(`'${name}' so'rovi: ${exc.message}`);
            throw exc;
        }
        queries.push({ name, sql });
    }
    const link = save(docs, title, "report.html", html);
    writeFileSync(`${docs.dir}/${link.split("/").at(-1)!.replace(/\.html$/, ".json")}`, JSON.stringify({ queries }), "utf8");
    return { file: link, title, queries: summary, note: LINK_NOTE };
}

export type ReportData = Record<string, { columns: string[]; rows: Record<string, Cell>[]; error?: string }>;

export async function runReportQueries(queries: ReportQuery[], db: ReadOnlyDB): Promise<ReportData> {
    const out: ReportData = {};
    await Promise.all(
        queries.map(async (q) => {
            try {
                const res = await db.run(q.sql);
                out[q.name] = { columns: res.columns, rows: res.rows.slice(0, MAX_ROWS).map((r) => Object.fromEntries(res.columns.map((c, i) => [c, r[i]]))) };
            } catch (exc) {
                out[q.name] = { columns: [], rows: [], error: exc instanceof QueryError ? exc.message : "error" };
            }
        }),
    );
    return out;
}

const safeJson = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(new RegExp("[\\u2028\\u2029]", "g"), (c) => "\\u" + c.charCodeAt(0).toString(16));

export function renderReport(html: string, o: { data: ReportData; theme: "light" | "dark"; locale: string }): string {
    const boot = { theme: o.theme, locale: o.locale, data: Object.fromEntries(Object.entries(o.data).map(([k, v]) => [k, v.rows])), columns: Object.fromEntries(Object.entries(o.data).map(([k, v]) => [k, v.columns])), errors: Object.fromEntries(Object.entries(o.data).filter(([, v]) => v.error).map(([k, v]) => [k, v.error])) };
    const chart = /\bChart\b|HUB\.chart/.test(html) ? `<script>${chartJs}</script>` : "";
    const kit = `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${KIT_CSS(o.theme)}</style><script>window.HUB_BOOT=${safeJson(boot)}</script>${chart}<script>${KIT_JS}</script>`;
    const at = /<head[^>]*>/i.exec(html) ?? /<html[^>]*>/i.exec(html);
    if (at) return html.slice(0, at.index + at[0].length) + kit + html.slice(at.index + at[0].length);
    return /^\s*<!doctype/i.test(html) ? html.replace(/^(\s*<!doctype[^>]*>)/i, `$1<head>${kit}</head>`) : `${kit}${html}`;
}

export function reportResponse(html: string): Response {
    return new Response(html, {
        headers: {
            "content-type": "text/html; charset=utf-8",
            "content-security-policy": "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:",
            "x-content-type-options": "nosniff",
            "referrer-policy": "no-referrer",
            "cache-control": "private, no-store",
        },
    });
}
