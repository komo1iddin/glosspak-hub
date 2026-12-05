import { pyRound } from "@/server/core/round";

import type { Abc, SupplyProfile } from "./profile";
import type { ReorderRules } from "./rules";

export interface DailySeries {
    sold: readonly number[];
    open: readonly (number | null)[];
}

export interface DailyDemand {
    rate: number;
    base: number;
    growth: number;
    inStockDays: number;
    outOfStockDays: number;
    oneOffDays: number;
    oneOffQty: number;
    seasonal: boolean;
}

const median = (xs: number[]): number => {
    if (!xs.length) return 0;
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function dailyDemand(series: DailySeries, end: number, profile: SupplyProfile, opts: { seasonal?: boolean; lastYearRate?: number | null } = {}): DailyDemand {
    const from = Math.max(0, end - profile.demandMonths * 30);
    const days: number[] = [];
    let outOfStock = 0;
    for (let i = from; i < end; i++) {
        const o = series.open[i];
        if (o !== null && o !== undefined && o <= 0) {
            outOfStock++;
            continue;
        }
        days.push(Math.max(series.sold[i] ?? 0, 0));
    }
    const usual = median(days.filter((v) => v > 0));
    const large = usual > 0 ? days.filter((v) => v > profile.oneOffFactor * usual).length : 0;
    let oneOffDays = 0;
    let oneOffQty = 0;
    const adjusted = days.map((v) => {
        if (large === 1 && v > profile.oneOffFactor * usual) {
            oneOffDays++;
            oneOffQty += v - usual;
            return usual;
        }
        return v;
    });
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    const base = avg(adjusted);
    const half = adjusted.length >> 1;
    const early = avg(adjusted.slice(0, half));
    const late = avg(adjusted.slice(half));
    const trend = half >= 7 && early > 0 ? late / early : profile.growthMin;
    const growth = Math.min(Math.max(trend, profile.growthMin), profile.growthMax);
    let rate = base * growth;
    const seasonal = Boolean(opts.seasonal && opts.lastYearRate && opts.lastYearRate > rate);
    if (seasonal) rate = opts.lastYearRate as number;
    return { rate, base, growth, inStockDays: days.length, outOfStockDays: outOfStock, oneOffDays, oneOffQty, seasonal };
}

export function abcClasses(values: ReadonlyMap<string, number>, profile: Pick<SupplyProfile, "abcA" | "abcB">): Map<string, Abc> {
    const list = [...values].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    const total = list.reduce((s, [, v]) => s + v, 0);
    const out = new Map<string, Abc>();
    let cum = 0;
    for (const [i, [k, v]] of list.entries()) {
        const before = cum / total;
        cum += v;
        out.set(k, i === 0 || before < profile.abcA ? "A" : before < profile.abcB ? "B" : "C");
    }
    for (const k of values.keys()) if (!out.has(k)) out.set(k, "C");
    return out;
}

export interface NewOrderInput {
    rate: number;
    abc: Abc;
    stock: number;
    inTransit: number;
    packSize?: number | null;
}

export interface NewOrder {
    coverDays: number;
    target: number;
    need: number;
    qty: number;
    supplyDays: number | null;
    runningOut: boolean;
}

export function newOrder(inp: NewOrderInput, profile: SupplyProfile, rules: Pick<ReorderRules, "usePackSize" | "roundUp">): NewOrder {
    const safety = profile.safetyDays[inp.abc];
    const coverDays = profile.leadDays + profile.reviewDays + safety;
    const target = inp.rate * coverDays;
    const usable = Math.max(inp.stock, 0);
    const need = target - usable - inp.inTransit;
    const supplyDays = inp.rate > 0 ? (usable + inp.inTransit) / inp.rate : null;
    return {
        coverDays,
        target,
        need,
        qty: roundUp(need, inp.packSize ?? null, rules),
        supplyDays,
        runningOut: supplyDays !== null && supplyDays < profile.leadDays + safety,
    };
}

function roundUp(qty: number, packSize: number | null, rules: Pick<ReorderRules, "usePackSize" | "roundUp">): number {
    if (qty <= 0) return 0;
    const q = pyRound(qty, 6);
    if (rules.usePackSize && packSize && packSize > 1) return Math.ceil(q / packSize) * packSize;
    return rules.roundUp ? Math.ceil(q) : q;
}
