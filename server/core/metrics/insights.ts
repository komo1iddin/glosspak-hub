import "server-only";

import type { Db } from "@/server/core/db";

import { compareWindow, MetricError, runMetric, shiftMonth } from "./query";
import type { Compare, DimId, MetricDef, MetricQuery, MetricScope, MetricUnit, MetricWindow } from "./types";

export type InsightQuery = Pick<MetricQuery, "metric" | "filter" | "from" | "to">;
type Run = { db: Db; defs: readonly MetricDef[]; scope: MetricScope };
type What = Pick<MetricQuery, "metric" | "filter">;

const delta = (cur: number | null, prev: number | null) => (cur != null && prev ? (cur - prev) / Math.abs(prev) : null);

function def(r: Run, id: string): MetricDef {
    const d = r.defs.find((x) => x.id === id);
    if (!d) throw new MetricError(`no metric '${id}' in the catalogue`, "unknown_metric", { metric: id });
    return d;
}

function needAdditive(d: MetricDef, insight: string): void {
    if (!d.additive) throw new MetricError(`'${insight}' needs a metric whose parts add up to its total; '${d.id}' does not`, "dim_not_allowed", { metric: d.id, insight });
}

const total = (r: Run, q: What, w: MetricWindow) => runMetric(r.db, r.defs, r.scope, { metric: q.metric, filter: q.filter, ...w }).total.value;

function rowsOf(r: Run, q: What, by: DimId, w: MetricWindow): Map<string, { name: string | null; value: number }> {
    const res = runMetric(r.db, r.defs, r.scope, { metric: q.metric, filter: q.filter, ...w, by });
    return new Map((res.rows ?? []).map((x) => [x.key, { name: x.name, value: x.value ?? 0 }]));
}

export type PeriodChange = {
    metric: string;
    unit: MetricUnit;
    window: MetricWindow;
    value: number | null;
    prev: { window: MetricWindow; value: number | null; delta: number | null };
    yoy: { window: MetricWindow; value: number | null; delta: number | null };
};

export function periodChange(r: Run, q: InsightQuery): PeriodChange {
    const d = def(r, q.metric);
    const w = { from: q.from, to: q.to };
    const value = total(r, q, w);
    const side = (c: Compare) => {
        const cw = compareWindow(w, c)!;
        const v = total(r, q, cw);
        return { window: cw, value: v, delta: delta(value, v) };
    };
    return { metric: d.id, unit: d.unit, window: w, value, prev: side("prev"), yoy: side("yoy") };
}

export type Contribution = { key: string; name: string | null; value: number; prev: number; change: number; shareOfChange: number | null };
export type Contributors = {
    metric: string;
    by: DimId;
    window: MetricWindow;
    compareWindow: MetricWindow;
    total: { value: number; prev: number; change: number };
    up: Contribution[];
    down: Contribution[];
    rest: number;
};

export function contributors(r: Run, q: InsightQuery & { by: DimId; compare?: Compare; top?: number }): Contributors {
    const d = def(r, q.metric);
    needAdditive(d, "contributors");
    const w = { from: q.from, to: q.to };
    const cw = compareWindow(w, q.compare ?? "prev")!;
    const cur = rowsOf(r, q, q.by, w);
    const prev = rowsOf(r, q, q.by, cw);
    const sum = (m: Map<string, { value: number }>) => [...m.values()].reduce((a, x) => a + x.value, 0);
    const tv = sum(cur);
    const tp = sum(prev);
    const change = tv - tp;
    const all: Contribution[] = [...new Set([...cur.keys(), ...prev.keys()])].map((key) => {
        const v = cur.get(key)?.value ?? 0;
        const p = prev.get(key)?.value ?? 0;
        return { key, name: cur.get(key)?.name ?? prev.get(key)?.name ?? null, value: v, prev: p, change: v - p, shareOfChange: change ? (v - p) / change : null };
    });
    const top = q.top ?? 5;
    const up = all.filter((x) => x.change > 0).sort((a, b) => b.change - a.change || a.key.localeCompare(b.key)).slice(0, top);
    const down = all.filter((x) => x.change < 0).sort((a, b) => a.change - b.change || a.key.localeCompare(b.key)).slice(0, top);
    const listed = [...up, ...down].reduce((a, x) => a + x.change, 0);
    return { metric: d.id, by: q.by, window: w, compareWindow: cw, total: { value: tv, prev: tp, change }, up, down, rest: change - listed };
}

export type Concentration = {
    metric: string;
    by: DimId;
    window: MetricWindow;
    total: number;
    objects: number;
    share: number;
    count: number;
    top: { key: string; name: string | null; value: number; share: number; cumulative: number }[];
};

export function concentration(r: Run, q: InsightQuery & { by: DimId; share?: number }): Concentration {
    const d = def(r, q.metric);
    needAdditive(d, "concentration");
    const share = q.share ?? 0.8;
    const w = { from: q.from, to: q.to };
    const list = [...rowsOf(r, q, q.by, w)].map(([key, x]) => ({ key, ...x })).filter((x) => x.value > 0).sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
    const sum = list.reduce((a, x) => a + x.value, 0);
    let run = 0;
    let count = 0;
    const top: Concentration["top"] = [];
    for (const x of list) {
        if (sum && run / sum >= share) break;
        run += x.value;
        count += 1;
        if (top.length < 20) top.push({ ...x, share: sum ? x.value / sum : 0, cumulative: sum ? run / sum : 0 });
    }
    return { metric: d.id, by: q.by, window: w, total: sum, objects: list.length, share, count, top };
}

export function monthlySeries(r: Run, q: Omit<InsightQuery, "from">, months: number): { month: string; value: number | null }[] {
    return Array.from({ length: months }, (_, i) => shiftMonth(q.to, i - months + 1)).map((m) => ({ month: m, value: total(r, q, { from: m, to: m }) }));
}

const median = (xs: readonly number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

export function robustZ(x: number, usual: readonly number[]): number | null {
    if (usual.length < 3) return null;
    const m = median(usual);
    const mad = median(usual.map((v) => Math.abs(v - m))) * 1.4826;
    if (mad > 0) return (x - m) / mad;
    return x === m ? 0 : null;
}

export type Anomaly = { key: string; name: string | null; value: number; usual: number; z: number | null };
export type Anomalies = { metric: string; window: MetricWindow; threshold: number; months: Anomaly[]; objects: Anomaly[] };

export function anomalies(r: Run, q: Omit<InsightQuery, "from"> & { by?: DimId | null; months?: number; threshold?: number; top?: number }): Anomalies {
    const d = def(r, q.metric);
    const n = q.months ?? 12;
    const threshold = q.threshold ?? 3;
    const series = monthlySeries(r, q, n).filter((x): x is { month: string; value: number } => x.value != null);
    const months: Anomaly[] = [];
    for (const x of series) {
        const others = series.filter((y) => y !== x).map((y) => y.value);
        const z = robustZ(x.value, others);
        if (z != null && Math.abs(z) >= threshold) months.push({ key: x.month, name: x.month, value: x.value, usual: median(others), z });
    }
    const objects: Anomaly[] = [];
    if (q.by) {
        const hist = Array.from({ length: Math.min(n, 6) }, (_, i) => shiftMonth(q.to, -i - 1)).map((m) => rowsOf(r, q, q.by!, { from: m, to: m }));
        const now = rowsOf(r, q, q.by, { from: q.to, to: q.to });
        for (const key of new Set([...now.keys(), ...hist.flatMap((h) => [...h.keys()])])) {
            const usual = hist.map((h) => h.get(key)?.value ?? 0);
            const value = now.get(key)?.value ?? 0;
            const z = robustZ(value, usual);
            const u = median(usual);
            if ((z != null && Math.abs(z) >= threshold) || (z == null && u !== 0 && value !== u)) {
                objects.push({ key, name: now.get(key)?.name ?? hist.find((h) => h.has(key))?.get(key)?.name ?? null, value, usual: u, z });
            }
        }
        objects.sort((a, b) => Math.abs(b.value - b.usual) - Math.abs(a.value - a.usual) || a.key.localeCompare(b.key));
    }
    return { metric: d.id, window: { from: shiftMonth(q.to, -n + 1), to: q.to }, threshold, months, objects: objects.slice(0, q.top ?? 10) };
}

export type Direction = "up" | "down" | "flat";
export type TrendChange = {
    metric: string;
    span: number;
    series: { month: string; value: number | null }[];
    before: { slope: number | null; direction: Direction | null };
    recent: { slope: number | null; direction: Direction | null };
    changed: boolean;
};

export function slope(ys: readonly number[]): number | null {
    if (ys.length < 2) return null;
    const n = ys.length;
    const mx = (n - 1) / 2;
    const my = ys.reduce((a, y) => a + y, 0) / n;
    const num = ys.reduce((a, y, i) => a + (i - mx) * (y - my), 0);
    const den = ys.reduce((a, _y, i) => a + (i - mx) ** 2, 0);
    return num / den;
}

export function trendChange(r: Run, q: Omit<InsightQuery, "from"> & { span?: number; flat?: number }): TrendChange {
    const d = def(r, q.metric);
    const span = q.span ?? 3;
    const flat = q.flat ?? 0.02;
    const series = monthlySeries(r, q, span * 2);
    const half = (xs: typeof series) => {
        if (xs.some((x) => x.value == null)) return { slope: null, direction: null };
        const ys = xs.map((x) => x.value!);
        const s = slope(ys)!;
        const level = Math.abs(ys.reduce((a, y) => a + y, 0) / ys.length);
        return { slope: s, direction: (level && Math.abs(s) / level < flat ? "flat" : s > 0 ? "up" : s < 0 ? "down" : "flat") as Direction };
    };
    const before = half(series.slice(0, span));
    const recent = half(series.slice(span));
    return { metric: d.id, span, series, before, recent, changed: before.direction != null && recent.direction != null && before.direction !== recent.direction };
}
