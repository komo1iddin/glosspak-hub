import { pyRound } from "@/server/core/round";

export function ageParts(debt: number, receipts: readonly number[]): number[] {
    const d = Math.max(debt, 0);
    const parts: number[] = [];
    let covered = 0;
    for (const r of receipts) {
        const upto = Math.min(d, Math.max(r, covered));
        parts.push(upto - covered);
        covered = upto;
    }
    parts.push(d - covered);
    return parts;
}

export const KINDS = ["revenue", "cost", "expense", "other_income", "other_expense"] as const;
export type Kind = (typeof KINDS)[number];

export type ProfitLadder = Record<Kind, number> & { gross: number; operating: number; net: number };

export function profit(totals: Readonly<Partial<Record<Kind, number | null>>>): ProfitLadder {
    const t = Object.fromEntries(KINDS.map((k) => [k, Number(totals[k] || 0)])) as Record<Kind, number>;
    const gross = t.revenue - t.cost;
    const operating = gross - t.expense;
    return { ...t, gross, operating, net: operating + t.other_income - t.other_expense };
}

function monthIndex(ym: string): number {
    const [y, m] = ym.split("-");
    return Number(y) * 12 + Number(m) - 1;
}

export function addMonths(ym: string, n: number): string {
    const i = monthIndex(ym) + n;
    const y = Math.floor(i / 12);
    const m = (((i % 12) + 12) % 12) + 1;
    return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;
}

export interface Period {
    months: string[];
    dan: string | null;
    gacha: string | null;
    prevDan: string | null;
    prevGacha: string | null;
    available: string[];
}

export function resolvePeriod(
    months: readonly string[],
    dan: string | null | undefined,
    gacha: string | null | undefined,
    current: string,
    defaultLen = 3,
    compare: "prev" | "yoy" = "prev",
): Period {
    if (!months.length) {
        return { months: [], dan: null, gacha: null, prevDan: null, prevGacha: null, available: [] };
    }
    const finished = months.filter((m) => m < current);
    const done = finished.length ? finished : months;
    const g = gacha != null && months.includes(gacha) ? gacha : done[done.length - 1];
    const fallback = maxStr(months[0], addMonths(g, -(defaultLen - 1)));
    const d = dan != null && months.includes(dan) && dan <= g ? dan : fallback;
    const n = monthIndex(g) - monthIndex(d) + 1;
    return {
        months: months.filter((m) => d <= m && m <= g),
        dan: d,
        gacha: g,
        prevDan: compare === "yoy" ? addMonths(d, -12) : addMonths(d, -n),
        prevGacha: compare === "yoy" ? addMonths(g, -12) : addMonths(d, -1),
        available: [...months],
    };
}

function maxStr(a: string, b: string): string {
    return a >= b ? a : b;
}

export interface PriceChange {
    narx: number | null;
    oldingiNarx: number | null;
    narxOzgarish: number | null;
    tasir: number | null;
}

export function priceChange(qty: number, amount: number, prevQty: number, prevAmount: number): PriceChange {
    const price = qty > 0 && amount > 0 ? amount / qty : null;
    const before = prevQty > 0 && prevAmount > 0 ? prevAmount / prevQty : null;
    if (price === null || before === null) {
        return { narx: price, oldingiNarx: before, narxOzgarish: null, tasir: null };
    }
    return {
        narx: price,
        oldingiNarx: before,
        narxOzgarish: pyRound((price - before) / before, 10),
        tasir: (price - before) * qty,
    };
}

export function netDebt(debt: number, advance: number, parts: readonly number[]): [number, number, number[]] {
    const off = Math.min(Math.max(debt, 0), Math.max(advance, 0));
    let left = off;
    const out = [...parts];
    for (let i = out.length - 1; i >= 0; i--) {
        const take = Math.min(out[i], left);
        out[i] -= take;
        left -= take;
    }
    return [debt - off, advance - off, out];
}

export interface AgeRange {
    from: number;
    to: number | null;
}

export function ageRanges(days: readonly number[]): AgeRange[] {
    const lows = [0, ...days.slice(0, -1).map((d) => d + 1)];
    return [...days.map((hi, i) => ({ from: lows[i], to: hi })), { from: days[days.length - 1], to: null }];
}
