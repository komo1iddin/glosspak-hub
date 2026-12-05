import "server-only";

import type { Db } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import type { ModuleManifest } from "@/server/core/registry/types";

import type { Compare, DimId, MetricDef, MetricQuery, MetricResult, MetricRow, MetricScope, MetricWindow } from "./types";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const NO_EMPLOYEE = "(none)";

export class MetricError extends HubError {
    constructor(message: string, code: "unknown_metric" | "dim_not_allowed" | "no_permission" | "bad_period", params: Record<string, unknown> = {}) {
        super(message, code, params);
        this.name = "MetricError";
    }
}

export function catalogue(modules: readonly ModuleManifest[]): MetricDef[] {
    const out: MetricDef[] = [];
    const seen = new Set<string>();
    for (const m of modules) {
        for (const d of m.metrics?.() ?? []) {
            if (seen.has(d.id)) throw new HubError(`metric '${d.id}' is defined twice`, "metrics");
            seen.add(d.id);
            out.push(d);
        }
    }
    return out;
}

export function visible(defs: readonly MetricDef[], perms: ReadonlySet<string>, ownScoped = false): MetricDef[] {
    return defs.filter((d) => allowed(d, perms, ownScoped));
}

function allowed(d: MetricDef, perms: ReadonlySet<string>, ownScoped: boolean): boolean {
    const need = typeof d.permission === "string" ? [d.permission] : (d.permission ?? []);
    return !need.length || need.some((p) => perms.has(p)) || (!!d.ownScope && ownScoped);
}

export function shiftMonth(ym: string, n: number): string {
    const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
    return `${String(Math.floor(i / 12)).padStart(4, "0")}-${String((i % 12) + 1).padStart(2, "0")}`;
}

const span = (w: MetricWindow) => (Number(w.to.slice(0, 4)) - Number(w.from.slice(0, 4))) * 12 + Number(w.to.slice(5, 7)) - Number(w.from.slice(5, 7)) + 1;

export function compareWindow(w: MetricWindow, compare: Compare | null | undefined): MetricWindow | null {
    if (!compare) return null;
    if (compare === "yoy") return { from: shiftMonth(w.from, -12), to: shiftMonth(w.to, -12) };
    const n = span(w);
    return { from: shiftMonth(w.from, -n), to: shiftMonth(w.from, -1) };
}

const delta = (cur: number | null, prev: number | null) => (cur != null && prev ? (cur - prev) / Math.abs(prev) : null);

export function runMetric(db: Db, defs: readonly MetricDef[], scope: MetricScope, q: MetricQuery): MetricResult {
    const def = defs.find((d) => d.id === q.metric);
    if (!def) throw new MetricError(`no metric '${q.metric}' in the catalogue`, "unknown_metric", { metric: q.metric, known: defs.map((d) => d.id) });
    if (!allowed(def, scope.perms, scope.customersOf != null)) throw new MetricError(`metric '${def.id}' needs permission '${def.permission}'`, "no_permission", { metric: def.id });
    if (!MONTH.test(q.from) || !MONTH.test(q.to) || q.from > q.to) throw new MetricError(`bad period ${q.from}..${q.to}`, "bad_period", { from: q.from, to: q.to });
    const by = q.by ?? null;
    const filter = Object.fromEntries(Object.entries(q.filter ?? {}).filter(([, v]) => v != null && v !== "")) as Partial<Record<DimId, string>>;
    const own = scope.customersOf ?? null;
    if (own !== null) {
        if (!def.dims.includes("masul")) throw new MetricError(`metric '${def.id}' cannot be limited to one's own customers`, "no_permission", { metric: def.id, scope: "own_customers" });
        if (filter.masul != null && filter.masul !== own) throw new MetricError("other employees' customers are outside this user's scope", "no_permission", { scope: "own_customers" });
        filter.masul = own || NO_EMPLOYEE;
    }
    for (const d of [...(by ? [by] : []), ...(Object.keys(filter) as DimId[])]) {
        if (!def.dims.includes(d)) throw new MetricError(`metric '${def.id}' has no dimension '${d}'`, "dim_not_allowed", { metric: def.id, dim: d, dims: def.dims });
    }
    const window = { from: q.from, to: q.to };
    const cmp = compareWindow(window, q.compare);
    const cur = def.compute({ db, scope, filter, by, ...window });
    const prev = cmp ? def.compute({ db, scope, filter, by, ...cmp }) : null;
    let rows: MetricRow[] | null = null;
    if (by) {
        const before = new Map((prev?.rows ?? []).map((r) => [r.key, r.value]));
        const sum = def.additive ? (cur.rows ?? []).reduce((a, r) => a + (r.value ?? 0), 0) : 0;
        rows = (cur.rows ?? []).map((r) => {
            const p = prev ? (before.get(r.key) ?? null) : null;
            return { key: r.key, name: r.name, value: r.value, prev: p, delta: delta(r.value, p), share: def.additive && sum ? (r.value ?? 0) / sum : null };
        });
        rows.sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity) || a.key.localeCompare(b.key));
    }
    const total = { value: cur.total, prev: prev ? prev.total : null, delta: prev ? delta(cur.total, prev.total) : null };
    return {
        metric: def.id,
        unit: def.unit,
        definition: def.definition,
        window,
        compareWindow: cmp,
        filter,
        by,
        total,
        rows: rows && q.limit ? rows.slice(0, q.limit) : rows,
        rowCount: rows ? rows.length : null,
    };
}
