import { addMonths } from "./periods";

export interface CohortCell {
    k: number;
    oy: string;
    customers: number;
    pct: number;
}

export interface Cohort {
    cohort: string;
    size: number;
    censored: boolean;
    cells: CohortCell[];
}

export function cohorts(
    active: readonly ReadonlySet<string>[],
    months: readonly string[],
    n: number,
    start?: string | null,
): Cohort[] {
    if (!months.length) return [];
    const s = start || months[0];
    const groups = new Map<string, ReadonlySet<string>[]>();
    for (const a of active) {
        if (!a.size) continue;
        const first = minOf(a);
        const g = groups.get(first);
        if (g) g.push(a);
        else groups.set(first, [a]);
    }
    const keys = [...groups.keys()].sort();
    const out: Cohort[] = [];
    for (const c of pyTail(keys, n)) {
        const members = groups.get(c)!;
        const idx = months.indexOf(c);
        const span = idx >= 0 ? idx : 0;
        const cells: CohortCell[] = [];
        for (let k = 0; k < months.length - span; k++) {
            const m = addMonths(c, k);
            const got = members.filter((a) => a.has(m)).length;
            cells.push({ k, oy: m, customers: got, pct: got / members.length });
        }
        out.push({ cohort: c, size: members.length, censored: c === s, cells: pySlice(cells, n) });
    }
    return out;
}

export interface CohortAverage {
    k: number;
    pct: number;
    cohorts: number;
}

export function cohortAverage(rows: readonly Pick<Cohort, "size" | "censored" | "cells">[]): CohortAverage[] {
    const out: CohortAverage[] = [];
    const real = rows.filter((c) => !c.censored);
    const maxLen = real.reduce((mx, c) => Math.max(mx, c.cells.length), 0);
    for (let k = 1; k < maxLen; k++) {
        const part = real.filter((c) => c.cells.length > k);
        const size = part.reduce((s, c) => s + c.size, 0);
        if (size) {
            const back = part.reduce((s, c) => s + c.cells[k].customers, 0);
            out.push({ k, pct: back / size, cohorts: part.length });
        }
    }
    return out;
}

export interface FlowRow {
    oy: string;
    yangi: number;
    qaytgan: number;
    yangiSumma: number;
    qaytganSumma: number;
    faol: number;
}

export function customerFlow(
    monthly: readonly Readonly<Record<string, number>>[],
    months: readonly string[],
    start: string | null | undefined,
): FlowRow[] {
    if (!start || !months.includes(start)) return [];
    const first = monthly.map((m) => {
        const keys = Object.keys(m);
        return keys.length ? minOf(keys) : null;
    });
    const out: FlowRow[] = [];
    for (const m of months.slice(months.indexOf(start) + 1)) {
        const row: FlowRow = { oy: m, yangi: 0, qaytgan: 0, yangiSumma: 0, qaytganSumma: 0, faol: 0 };
        monthly.forEach((sales, i) => {
            if (!Object.hasOwn(sales, m)) return;
            if (first[i] === m) {
                row.yangi += 1;
                row.yangiSumma += sales[m];
            } else {
                row.qaytgan += 1;
                row.qaytganSumma += sales[m];
            }
        });
        row.faol = row.yangi + row.qaytgan;
        out.push(row);
    }
    return out;
}

function minOf(xs: Iterable<string>): string {
    let best: string | undefined;
    for (const x of xs) if (best === undefined || x < best) best = x;
    return best as string;
}

function pyTail<T>(xs: readonly T[], n: number): T[] {
    return n === 0 ? [...xs] : xs.slice(-n);
}

function pySlice<T>(xs: readonly T[], n: number): T[] {
    return xs.slice(0, n);
}
