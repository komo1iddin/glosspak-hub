import { addDays, daysBetween } from "@/server/core/dates";
import { pyRound } from "@/server/core/round";

import { leadTimeFast, leadTimeTypical, type ReorderRules } from "./rules";

export const STATUSES = [
    "KECHIKKAN",
    "HOZIR_BUYURTMA",
    "REJADA",
    "YETARLI",
    "SOTUV_YOQ",
] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_PRIORITY: Readonly<Record<Status, number>> = Object.freeze(
    Object.fromEntries(STATUSES.map((s, i) => [s, i])) as Record<Status, number>,
);

export interface ReorderInput {
    productKey: string;
    code: string;
    name: string;
    monthly: readonly number[];
    stock: number;
    inTransit?: number;
    arrival?: string | null;
    packSize?: number | null;
}

export function expectedArrival(parts: readonly { qty: number; eta: string | null; orderedOn: string | null }[], leadDays: number): string | null {
    let best: string | null = null;
    for (const p of parts) {
        if (!(p.qty > 0)) continue;
        const d = p.eta ? p.eta.slice(0, 10) : p.orderedOn ? addDays(p.orderedOn.slice(0, 10), leadDays) : null;
        if (d && (best === null || d < best)) best = d;
    }
    return best;
}

export type ReorderNote =
    | { code: "no_sales" }
    | { code: "enough" }
    | { code: "enough_check_transit"; days: number }
    | { code: "late"; days: number; leadFast: number; lead: number; gap: number; gapFast: number; gapFastPositive: boolean }
    | { code: "order_now"; stockoutDate: string; lead: number }
    | { code: "planned"; deadline: string }
    | { code: "negative_stock"; stock: number }
    | { code: "arrival_gap"; stockoutDate: string; arrival: string; days: number }
    | { code: "arrival_unknown" };

export interface ReorderResult {
    productKey: string;
    code: string;
    name: string;
    monthly: number[];
    maxMonth: number;
    targetQty: number;
    stock: number;
    inTransit: number;
    netNeed: number;
    orderQty: number;
    dailyRate: number;
    coverDays: number | null;
    stockoutDate: string | null;
    orderDeadline: string | null;
    status: Status;
    notes: ReorderNote[];
}

export function orderQuantity(inp: ReorderInput, rules: ReorderRules): [number, number, number, number] {
    const maxMonth = inp.monthly.length ? Math.max(...inp.monthly) : 0;
    const target = maxMonth * rules.coverageMonths;
    const transit = rules.subtractInTransit ? (inp.inTransit ?? 0) : 0;
    const stock = usableStock(inp.stock);
    const netNeed = target - stock - transit;
    const k = 1 + rules.bufferPct;
    let raw: number;
    if (rules.bufferMode === "gross") {
        raw = Math.max(target * k - stock - transit, 0);
    } else {
        raw = Math.max(netNeed, 0) * k;
    }
    const qty = roundQty(raw, inp.packSize ?? null, rules);
    return [maxMonth, target, netNeed, qty];
}

export function usableStock(stock: number): number {
    return Math.max(stock, 0);
}

function roundQty(qty: number, packSize: number | null, rules: ReorderRules): number {
    if (qty <= 0) return 0;
    const q = pyRound(qty, 6);
    if (rules.usePackSize && packSize && packSize > 1) return Math.ceil(q / packSize) * packSize;
    return rules.roundUp ? Math.ceil(q) : q;
}

export function evaluate(inp: ReorderInput, asOf: string, rules: ReorderRules): ReorderResult {
    const [maxMonth, target, netNeed, qty] = orderQuantity(inp, rules);
    const daily = maxMonth > 0 ? maxMonth / rules.daysPerMonth : 0;
    const lt = leadTimeTypical(rules);
    const ltFast = leadTimeFast(rules);
    const inTransit = inp.inTransit ?? 0;

    let cover: number | null = null;
    let stockout: string | null = null;
    let supply: number | null = null;
    let runOut: string | null = null;
    let deadline: string | null = null;
    if (daily > 0) {
        cover = usableStock(inp.stock) / daily;
        stockout = addDays(asOf, Math.floor(cover));
        supply = (usableStock(inp.stock) + (rules.subtractInTransit ? inTransit : 0)) / daily;
        runOut = addDays(asOf, Math.floor(supply));
        deadline = addDays(runOut, -(lt + rules.reviewBufferDays));
    }

    let status: Status;
    const notes: ReorderNote[] = [];
    if (maxMonth <= 0) {
        status = "SOTUV_YOQ";
        notes.push({ code: "no_sales" });
    } else if (qty <= 0) {
        status = "YETARLI";
        notes.push({ code: "enough" });
    } else if (supply !== null && supply < lt) {
        const gap = lt - supply;
        const gapFast = Math.max(ltFast - supply, 0);
        status = "KECHIKKAN";
        notes.push({
            code: "late",
            days: pyRound(supply),
            leadFast: ltFast,
            lead: lt,
            gap: pyRound(gap),
            gapFast: pyRound(gapFast),
            gapFastPositive: gapFast > 0,
        });
    } else if (supply !== null && supply < lt + rules.reviewBufferDays) {
        status = "HOZIR_BUYURTMA";
        notes.push({ code: "order_now", stockoutDate: runOut as string, lead: lt });
    } else {
        status = "REJADA";
        notes.push({ code: "planned", deadline: deadline as string });
    }

    if (rules.subtractInTransit && inTransit > 0 && stockout !== null) {
        const arrival = inp.arrival ?? null;
        if (arrival === null) notes.push({ code: "arrival_unknown" });
        else if (stockout < arrival) notes.push({ code: "arrival_gap", stockoutDate: stockout, arrival, days: daysBetween(stockout, arrival) });
    }

    if (inp.stock < 0) notes.push({ code: "negative_stock", stock: inp.stock });

    return {
        productKey: inp.productKey,
        code: inp.code,
        name: inp.name,
        monthly: [...inp.monthly],
        maxMonth,
        targetQty: target,
        stock: inp.stock,
        inTransit,
        netNeed,
        orderQty: qty,
        dailyRate: daily,
        coverDays: cover,
        stockoutDate: stockout,
        orderDeadline: deadline,
        status,
        notes,
    };
}

export function evaluateAll(inputs: readonly ReorderInput[], asOf: string, rules: ReorderRules): ReorderResult[] {
    const results = inputs.map((i) => evaluate(i, asOf, rules));
    return results.sort(
        (a, b) =>
            STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status] ||
            cmpNum(a.coverDays ?? Infinity, b.coverDays ?? Infinity) ||
            cmpStr(a.code, b.code),
    );
}

function cmpNum(a: number, b: number): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

function cmpStr(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}
