import "server-only";

import type { Db } from "@/server/core/db";

import { abcClasses, dailyDemand, newOrder } from "./demand";
import type { ReorderResult } from "./engine";
import { dailyHistory } from "./history";
import type { Abc, SupplyProfile } from "./profile";
import type { ReorderRules } from "./rules";

export interface NewRuleRow {
    key: string;
    code: string;
    name: string;
    abc: Abc;
    rate: number;
    stock: number;
    inTransit: number;
    qty: number;
    days: number | null;
    runningOut: boolean;
}

export function evaluateNewRule(db: Db, results: readonly ReorderResult[], rules: ReorderRules, profile: SupplyProfile): NewRuleRow[] | null {
    let h: ReturnType<typeof dailyHistory>;
    try {
        h = dailyHistory(db, rules, profile);
    } catch {
        return null;
    }
    const end = h.dates.length;
    const values = new Map<string, number>();
    for (const p of h.products) {
        let q = 0;
        for (let i = Math.max(0, end - 365); i < end; i++) q += Math.max(p.series.sold[i] ?? 0, 0);
        values.set(p.key, q * (p.unitCost ?? 1));
    }
    const abc = abcClasses(values, profile);
    const byKey = new Map(results.map((r) => [r.productKey, r]));
    const out: NewRuleRow[] = [];
    for (const p of h.products) {
        const r = byKey.get(p.key);
        if (!r) continue;
        const rate = dailyDemand(p.series, end, profile, { seasonal: p.seasonal }).rate;
        const cls = abc.get(p.key) ?? "C";
        const o = newOrder({ rate, abc: cls, stock: r.stock, inTransit: r.inTransit, packSize: p.packSize }, profile, rules);
        out.push({ key: p.key, code: p.code, name: p.name, abc: cls, rate, stock: r.stock, inTransit: r.inTransit, qty: o.qty, days: o.supplyDays, runningOut: o.runningOut });
    }
    return out;
}

export type RunningOut = NewRuleRow & { days: number };

export function runningOut(db: Db, results: readonly ReorderResult[], rules: ReorderRules, profile: SupplyProfile): RunningOut[] | null {
    const all = evaluateNewRule(db, results, rules, profile);
    if (all === null) return null;
    return all.filter((r): r is RunningOut => r.runningOut && r.days !== null).sort((a, b) => a.days - b.days || (a.code < b.code ? -1 : 1));
}
