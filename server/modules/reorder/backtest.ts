import { abcClasses, dailyDemand, newOrder, type DailySeries } from "./demand";
import { orderQuantity } from "./engine";
import type { Abc, RuleChoice, SupplyProfile } from "./profile";
import type { ReorderRules } from "./rules";

export interface BacktestProduct {
    key: string;
    code: string;
    name: string;
    packSize: number | null;
    unitCost: number | null;
    seasonal: boolean;
    series: DailySeries;
    received?: readonly number[];
}

export interface BacktestInput {
    dates: readonly string[];
    from: number;
    to: number;
    products: readonly BacktestProduct[];
    profile: SupplyProfile;
    rules: ReorderRules;
}

export interface Measure {
    stockoutDays: number;
    lostQty: number;
    avgStockQty: number;
    avgStockValue: number;
    orders: number;
    orderedQty: number;
    byMonth: Record<string, number>;
}

export interface ProductResult {
    key: string;
    code: string;
    name: string;
    abc: Abc;
    actual: Measure;
    old: Measure;
    new: Measure;
}

export interface BacktestResult {
    from: string;
    to: string;
    days: number;
    products: ProductResult[];
    total: Record<"actual" | RuleChoice, Measure>;
}

const empty = (): Measure => ({ stockoutDays: 0, lostQty: 0, avgStockQty: 0, avgStockValue: 0, orders: 0, orderedQty: 0, byMonth: {} });

const bump = (m: Measure, date: string) => {
    const k = date.slice(0, 7);
    m.byMonth[k] = (m.byMonth[k] ?? 0) + 1;
};

export function demandSeries(s: DailySeries): number[] {
    const out: number[] = [];
    for (let i = 0; i < s.sold.length; i++) {
        const o = s.open[i];
        if (o === null || o === undefined || o > 0) {
            out.push(Math.max(s.sold[i] ?? 0, 0));
            continue;
        }
        let sum = 0;
        let n = 0;
        for (let j = Math.max(0, i - 30); j < i; j++) {
            const oj = s.open[j];
            if (oj === null || oj === undefined || oj > 0) {
                sum += Math.max(s.sold[j] ?? 0, 0);
                n++;
            }
        }
        out.push(n ? sum / n : 0);
    }
    return out;
}

function monthsBefore(dates: readonly string[], sold: readonly number[], t: number, months: number): number[] {
    const cur = dates[t].slice(0, 7);
    const keys: string[] = [];
    let [y, m] = cur.split("-").map(Number);
    for (let i = 0; i < months; i++) {
        m -= 1;
        if (m === 0) (m = 12), (y -= 1);
        keys.unshift(`${y}-${String(m).padStart(2, "0")}`);
    }
    const sums = new Map(keys.map((k) => [k, 0]));
    for (let i = 0; i < t; i++) {
        const k = dates[i].slice(0, 7);
        if (sums.has(k)) sums.set(k, (sums.get(k) as number) + Math.max(sold[i] ?? 0, 0));
    }
    return keys.map((k) => sums.get(k) as number);
}

function lastYearRate(dates: readonly string[], sold: readonly number[], t: number, days: number): number | null {
    const start = t - 365;
    if (start < 0) return null;
    let sum = 0;
    for (let i = start; i < Math.min(start + days, dates.length); i++) sum += Math.max(sold[i] ?? 0, 0);
    return sum / days;
}

export function backtest(inp: BacktestInput): BacktestResult {
    const { dates, from, to, products, profile, rules } = inp;
    const days = to - from;
    const demand = new Map(products.map((p) => [p.key, demandSeries(p.series)]));

    const abcAt = new Map<number, Map<string, Abc>>();
    for (let t = from; t < to; t += profile.reviewDays) {
        const values = new Map<string, number>();
        for (const p of products) {
            let q = 0;
            for (let i = Math.max(0, t - 365); i < t; i++) q += Math.max(p.series.sold[i] ?? 0, 0);
            values.set(p.key, q * (p.unitCost ?? 1));
        }
        abcAt.set(t, abcClasses(values, profile));
    }

    const lastAbc = abcAt.get([...abcAt.keys()].pop() as number) ?? new Map<string, Abc>();
    const results: ProductResult[] = [];
    for (const p of products) {
        const d = demand.get(p.key) as number[];
        const open0 = p.series.open[from] ?? 0;

        const actual = empty();
        let actualSum = 0;
        for (let t = from; t < to; t++) {
            const o = p.series.open[t] ?? 0;
            if (o <= 0 && d[t] > 0) (actual.stockoutDays += 1), (actual.lostQty += d[t]), bump(actual, dates[t]);
            const close = t + 1 < p.series.open.length ? (p.series.open[t + 1] ?? 0) : o - Math.max(p.series.sold[t] ?? 0, 0);
            actualSum += Math.max(close, 0);
        }
        actual.avgStockQty = actualSum / days;

        const simulate = (rule: RuleChoice): Measure => {
            const m = empty();
            const arrivals = new Map<number, number>();
            const pipelineEnd = Math.min(from + profile.leadDays, to);
            for (let t = from; t < pipelineEnd; t++) {
                const q = Math.max(p.received?.[t] ?? 0, 0);
                if (q > 0) arrivals.set(t, (arrivals.get(t) ?? 0) + q);
            }
            let stock = Math.max(open0, 0);
            let sum = 0;
            for (let t = from; t < to; t++) {
                stock += arrivals.get(t) ?? 0;
                if ((t - from) % profile.reviewDays === 0) {
                    let transit = 0;
                    for (const [at, q] of arrivals) if (at > t) transit += q;
                    let qty: number;
                    if (rule === "old") {
                        qty = orderQuantity({ productKey: p.key, code: p.code, name: p.name, monthly: monthsBefore(dates, p.series.sold, t, rules.months), stock, inTransit: transit, packSize: p.packSize }, rules)[3];
                    } else {
                        const rate = dailyDemand(p.series, t, profile, { seasonal: p.seasonal, lastYearRate: p.seasonal ? lastYearRate(dates, p.series.sold, t, profile.leadDays) : null }).rate;
                        const abc = abcAt.get(t)?.get(p.key) ?? "C";
                        qty = newOrder({ rate, abc, stock, inTransit: transit, packSize: p.packSize }, profile, rules).qty;
                    }
                    if (qty > 0) {
                        const at = t + profile.leadDays;
                        arrivals.set(at, (arrivals.get(at) ?? 0) + qty);
                        m.orders += 1;
                        m.orderedQty += qty;
                    }
                }
                const served = Math.min(stock, d[t]);
                const lost = d[t] - served;
                stock -= served;
                if (lost > 1e-9) (m.stockoutDays += 1), (m.lostQty += lost), bump(m, dates[t]);
                sum += stock;
            }
            m.avgStockQty = sum / days;
            return m;
        };

        const res: ProductResult = { key: p.key, code: p.code, name: p.name, abc: lastAbc.get(p.key) ?? "C", actual, old: simulate("old"), new: simulate("new") };
        for (const k of ["actual", "old", "new"] as const) res[k].avgStockValue = p.unitCost !== null ? res[k].avgStockQty * p.unitCost : 0;
        results.push(res);
    }

    const total = { actual: empty(), old: empty(), new: empty() };
    for (const r of results) {
        for (const k of ["actual", "old", "new"] as const) {
            const a = total[k];
            const b = r[k];
            a.stockoutDays += b.stockoutDays;
            a.lostQty += b.lostQty;
            a.avgStockQty += b.avgStockQty;
            a.avgStockValue += b.avgStockValue;
            a.orders += b.orders;
            a.orderedQty += b.orderedQty;
            for (const [k2, v] of Object.entries(b.byMonth)) a.byMonth[k2] = (a.byMonth[k2] ?? 0) + v;
        }
    }
    return { from: dates[from], to: dates[to - 1], days, products: results, total };
}
