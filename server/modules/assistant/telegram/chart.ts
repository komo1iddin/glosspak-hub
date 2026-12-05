import "server-only";

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

import type { ToolSpec } from "@/server/core/llm";
import { QueryError } from "@/server/core/readonly";

import { slug, type Documents } from "../documents";
import { ToolError } from "../loop";

export const CHART_TOOL = "make_chart";
export const CHART_TYPES = ["bar", "hbar", "line"] as const;
type ChartType = (typeof CHART_TYPES)[number];
export const WIDGET_COMPRESSED_LIMIT = 4096;
export const CHART_NAME = /^[A-Za-z0-9_-]{1,60}-[0-9a-f]{8}\.chart\.json$/;
const MAX_BARS = 12;
const MAX_POINTS = 31;
const MAX_SERIES = 3;

export type ChartWidget = { html: string; height: number };

export const CHART_SPEC: ToolSpec = {
    name: CHART_TOOL,
    description:
        "Draw a real chart (graph, diagram, 'visual') that is sent to the reader's Telegram chat right after your answer. " +
        "Use it whenever the reader asks for a chart, a graph, a diagram or to 'show visually'; never draw text bars yourself. " +
        "One read-only SQL SELECT over the same views as sql_query; the app draws it, you never write HTML and you do not see the rows. " +
        `'bar' = rows of (short label, number), at most ${MAX_BARS} rows (months, weeks, categories); ` +
        `'hbar' = ranking, rows of (label, number), at most ${MAX_BARS} rows ordered by the number, use it for long labels (products, customers); ` +
        `'line' = trend, rows of (date or month, 1-${MAX_SERIES} numeric columns) in time order, at most ${MAX_POINTS} rows. ` +
        "The first column is the label, the rest are numbers; bar and hbar numbers cannot be negative. Name columns in the reader's language with AS " +
        "(they become the legend of a line chart) and put the unit in the title (e.g. 'Koala sotuvi, млн сўм'). " +
        "Draw one for every analysis or comparison that has a trend or a ranking (this month vs last month, by product, by customer) even if the reader did not say 'chart'; skip it for a single number or a short answer. " +
        "Check the query with sql_query first (with a LIMIT), then call this. The chart arrives by itself: do NOT paste a link or a text " +
        "chart, just give ONE or TWO lines with the conclusion.",
    inputSchema: {
        type: "object",
        properties: {
            title: { type: "string", description: "chart title in the reader's language, with the unit; at most 60 characters" },
            type: { type: "string", enum: [...CHART_TYPES] },
            sql: { type: "string", description: "the SELECT statement" },
        },
        required: ["title", "type", "sql"],
        additionalProperties: false,
    },
    strict: true,
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const r1 = (n: number) => Math.round(n * 10) / 10;

export function compact(v: number, ru: boolean): string {
    const a = Math.abs(v);
    const num = (x: number, d: number) => x.toFixed(d).replace(/\.?0+$/, "").replace(".", ",");
    if (a >= 1e9) return `${num(v / 1e9, 1)} млрд`;
    if (a >= 1e6) return `${num(v / 1e6, 1)} млн`;
    if (a >= 1e4) return `${num(v / 1e3, 1)} ${ru ? "тыс" : "минг"}`;
    return num(v, a < 100 && !Number.isInteger(v) ? 1 : 0);
}

const STYLE =
    "<style>body{margin:0}svg{display:block;width:100%;height:auto}text{font:10px sans-serif}.t{fill:var(--tg-theme-text-color,#222)}" +
    ".h{fill:var(--tg-theme-hint-color,#888)}.b{fill:var(--tg-theme-button-color,#2b7fff)}.c1{fill:#14b8a6}.c2{fill:#f59e0b}" +
    ".s{stroke:var(--tg-theme-hint-color,#888);stroke-width:.5;opacity:.5}.l{fill:none;stroke-width:2;stroke-linejoin:round}" +
    ".l0{stroke:var(--tg-theme-button-color,#2b7fff)}.l1{stroke:#14b8a6}.l2{stroke:#f59e0b}.ttl{font-weight:600;font-size:12px}</style>";

const W = 320;
const svg = (h: number, body: string) => `${STYLE}<svg viewBox="0 0 ${W} ${h}">${body}</svg>`;
const heading = (title: string) => `<text class="t ttl" x="8" y="16">${esc(cut(title, 48))}</text>`;

type Table = { columns: string[]; rows: (string | number | null)[][] };

function hbar(title: string, t: Table, ru: boolean): ChartWidget {
    const max = Math.max(...t.rows.map((r) => Number(r[1])), 1);
    const rowH = 22;
    const body = t.rows
        .map((r, i) => {
            const y = 30 + i * rowH;
            const w = r1((Number(r[1]) / max) * 150);
            return `<text class="t" x="8" y="${y + 11}">${esc(cut(String(r[0] ?? ""), 18))}</text><rect class="b" x="112" y="${y}" width="${Math.max(w, 1)}" height="14" rx="2"/><text class="t" x="${r1(116 + w)}" y="${y + 11}">${compact(Number(r[1]), ru)}</text>`;
        })
        .join("");
    const h = 36 + t.rows.length * rowH;
    return { html: svg(h, heading(title) + body), height: h };
}

function bar(title: string, t: Table, ru: boolean): ChartWidget {
    const n = t.rows.length;
    const max = Math.max(...t.rows.map((r) => Number(r[1])), 1);
    const slot = (W - 16) / n;
    const bw = Math.min(slot * 0.62, 34);
    const base = 190;
    const body = t.rows
        .map((r, i) => {
            const hgt = r1((Number(r[1]) / max) * 140);
            const x = r1(8 + slot * i + (slot - bw) / 2);
            const cx = r1(x + bw / 2);
            return `<rect class="b" x="${x}" y="${r1(base - Math.max(hgt, 1))}" width="${r1(bw)}" height="${Math.max(hgt, 1)}" rx="2"/><text class="t" x="${cx}" y="${r1(base - hgt - 4)}" text-anchor="middle" style="font-size:9px">${compact(Number(r[1]), ru)}</text><text class="h" x="${cx}" y="${base + 13}" text-anchor="middle" style="font-size:9px">${esc(cut(String(r[0] ?? ""), Math.max(4, Math.floor(slot / 5))))}</text>`;
        })
        .join("");
    return { html: svg(210, `${heading(title)}<line class="s" x1="8" y1="${base}" x2="${W - 8}" y2="${base}"/>${body}`), height: 210 };
}

function line(title: string, t: Table, ru: boolean): ChartWidget {
    const series = t.columns.length - 1;
    const vals = t.rows.flatMap((r) => r.slice(1).map(Number));
    const lo = Math.min(0, ...vals);
    const hi = Math.max(...vals, lo + 1);
    const [x0, x1, y0, y1] = [14, W - 14, 170, 36];
    const px = (i: number) => r1(x0 + (t.rows.length === 1 ? 0 : (i / (t.rows.length - 1)) * (x1 - x0)));
    const py = (v: number) => r1(y0 - ((v - lo) / (hi - lo)) * (y0 - y1));
    const paths = Array.from({ length: series }, (_v, s) => {
        const pts = t.rows.map((r, i) => `${px(i)},${py(Number(r[s + 1]))}`).join(" ");
        const last = t.rows.length - 1;
        const dot = `<circle class="${s === 0 ? "b" : `c${s}`}" cx="${px(last)}" cy="${py(Number(t.rows[last][s + 1]))}" r="3"/>`;
        return `<polyline class="l l${s}" points="${pts}"/>${dot}`;
    }).join("");
    const lastRow = t.rows[t.rows.length - 1];
    const peak = vals.indexOf(Math.max(...vals));
    const peakRow = Math.floor(peak / series);
    const marks =
        `<text class="t" x="${x1}" y="${y1 - 6}" text-anchor="end">${compact(Number(lastRow[1]), ru)}</text>` +
        (peakRow !== t.rows.length - 1 ? `<text class="h" x="${px(peakRow)}" y="${py(Number(t.rows[peakRow][1 + (peak % series)])) - 6}" text-anchor="middle">${compact(Math.max(...vals), ru)}</text>` : "");
    const axis = [0, Math.floor((t.rows.length - 1) / 2), t.rows.length - 1]
        .filter((v, i, a) => a.indexOf(v) === i)
        .map((i) => `<text class="h" x="${px(i)}" y="${y0 + 14}" text-anchor="${i === 0 ? "start" : i === t.rows.length - 1 ? "end" : "middle"}">${esc(cut(String(t.rows[i][0] ?? ""), 12))}</text>`)
        .join("");
    const legend =
        series > 1
            ? t.columns
                  .slice(1)
                  .map((c, s) => `<text class="${s === 0 ? "b" : `c${s}`}" x="${8 + s * 100}" y="${y0 + 30}">● ${esc(cut(c, 14))}</text>`)
                  .join("")
            : "";
    const h = series > 1 ? 206 : 190;
    return { html: svg(h, `${heading(title)}<line class="s" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y0}"/>${paths}${marks}${axis}${legend}`), height: h };
}

export function checkChart(type: ChartType, t: Table): void {
    const fail = (why: string): never => {
        throw new ToolError(`make_chart (${type}): ${why}`);
    };
    if (t.rows.length < 2) fail("kamida 2 qator kerak");
    if (t.columns.length < 2) fail("kamida 2 ustun: yorliq va son");
    if (!t.rows.every((r) => r.slice(1).every((v) => typeof v === "number" && Number.isFinite(v)))) fail("1-ustundan keyingilari son bo'lishi kerak");
    if (type === "line") {
        if (t.columns.length > 1 + MAX_SERIES) fail(`ko'pi bilan ${MAX_SERIES} ta son ustuni`);
        if (t.rows.length > MAX_POINTS) fail(`ko'pi bilan ${MAX_POINTS} nuqta, ${t.rows.length} keldi: LIMIT yoki oyma-oy yig'ing`);
        return;
    }
    if (t.columns.length !== 2) fail("aynan 2 ustun: yorliq va son");
    if (t.rows.length > MAX_BARS) fail(`ko'pi bilan ${MAX_BARS} qator, ${t.rows.length} keldi: LIMIT qo'ying`);
    if (t.rows.some((r) => Number(r[1]) < 0)) fail("manfiy qiymat bo'lmasin: 'line' ishlating");
}

export function drawChart(type: ChartType, title: string, t: Table, ru = false): ChartWidget {
    checkChart(type, t);
    return (type === "hbar" ? hbar : type === "bar" ? bar : line)(title, t, ru);
}

export async function makeChart(docs: Documents, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const type = String(args.type ?? "") as ChartType;
    if (!CHART_TYPES.includes(type)) throw new ToolError(`type: ${CHART_TYPES.join(", ")} dan biri`);
    const title = docs.mask.unmask(String(args.title ?? "").trim()) || "Grafik";
    let res;
    try {
        res = await docs.db.run(docs.mask.unmask(String(args.sql ?? "")));
    } catch (exc) {
        if (exc instanceof QueryError) throw new ToolError(exc.message);
        throw exc;
    }
    const widget = drawChart(type, title, { columns: res.columns, rows: res.rows }, docs.locale === "ru");
    if (/\u0000/.test(widget.html) || deflateSync(Buffer.from(widget.html), { level: 9 }).length > WIDGET_COMPRESSED_LIMIT) {
        throw new ToolError("Grafik Telegram vidjetiga sig'madi: qatorlarni kamaytiring");
    }
    mkdirSync(docs.dir, { recursive: true });
    writeFileSync(join(docs.dir, `${slug(title)}-${randomBytes(4).toString("hex")}.chart.json`), JSON.stringify(widget));
    return { type, rows: res.rows.length, note: "The chart is sent to the reader by itself after your answer. Do not add a link; give the conclusion in one or two lines." };
}

export function listCharts(dir: string): string[] {
    return existsSync(dir) ? readdirSync(dir).filter((f) => CHART_NAME.test(f)) : [];
}

export function takeChart(dir: string, name: string): ChartWidget | null {
    if (!CHART_NAME.test(name)) return null;
    const path = join(dir, name);
    try {
        const w = JSON.parse(readFileSync(path, "utf8")) as ChartWidget;
        return typeof w.html === "string" && Number.isFinite(w.height) ? w : null;
    } catch {
        return null;
    } finally {
        rmSync(path, { force: true });
    }
}
