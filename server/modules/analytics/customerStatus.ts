import { addMonths } from "./periods";
import { delta, ratio } from "./metrics";
import type { AnalyticsRules } from "./rules";

export const CUSTOMER_STATUSES = ["YANGI", "OSMOQDA", "FAOL", "PASAYMOQDA", "YOQOLGAN", "BIR_MARTALIK"] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

export const CUSTOMER_STATUS_LEGACY: Readonly<Record<CustomerStatus, string>> = Object.freeze({
    YANGI: "Yangi",
    OSMOQDA: "O'smoqda",
    FAOL: "Faol",
    PASAYMOQDA: "Pasaymoqda",
    YOQOLGAN: "Yo'qolgan",
    BIR_MARTALIK: "Bir martalik",
});

type StatusRules = Pick<AnalyticsRules, "customerLostMonths" | "customerNewMonths" | "customerDeclinePct">;

export function customerStatus(
    recFirst: string | null,
    recLast: string | null,
    last3: number,
    prev3: number,
    lastMonth: string,
    rules: StatusRules,
): CustomerStatus {
    const lostFrom = addMonths(lastMonth, -(rules.customerLostMonths - 1));
    const newFrom = addMonths(lastMonth, -(rules.customerNewMonths - 1));
    const d = rules.customerDeclinePct;
    if (recLast === null) return "BIR_MARTALIK";
    if (recLast < lostFrom) return "YOQOLGAN";
    if ((recFirst as string) >= newFrom) return "YANGI";
    if (prev3 > 0 && last3 < prev3 * (1 - d)) return "PASAYMOQDA";
    if (prev3 > 0 && last3 > prev3 * (1 + d)) return "OSMOQDA";
    return "FAOL";
}

export interface CustomerMonthRow {
    key: string;
    nomi: string | null;
    guruh: string | null;
    oy: string;
    sales: number | null;
    profit: number | null;
    rec: number | null;
    recRows: number | null;
}

export interface CustomerStat {
    key: string;
    nomi: string | null;
    guruh: string | null;
    sales: number;
    profit: number;
    first: string;
    last: string;
    months: number;
    last3: number;
    prev3: number;
    oneOffSales: number;
    margin: number | null;
    trend: number | null;
    status: CustomerStatus;
    active: Set<string>;
    monthly: Record<string, number>;
}

export function customerStats(rows: readonly CustomerMonthRow[], lastMonth: string, rules: StatusRules): CustomerStat[] {
    const l3 = new Set([0, 1, 2].map((i) => addMonths(lastMonth, -i)));
    const p3 = new Set([3, 4, 5].map((i) => addMonths(lastMonth, -i)));
    type Acc = Omit<CustomerStat, "margin" | "trend" | "status"> & { recFirst: string | null; recLast: string | null };
    const acc = new Map<string, Acc>();
    for (const r of rows) {
        let a = acc.get(r.key);
        if (!a) {
            a = {
                key: r.key, nomi: r.nomi, guruh: r.guruh, sales: 0, profit: 0, first: r.oy, last: r.oy, months: 0,
                last3: 0, prev3: 0, oneOffSales: 0, recFirst: null, recLast: null, active: new Set(), monthly: {},
            };
            acc.set(r.key, a);
        }
        const rec = r.rec || 0;
        a.sales += r.sales || 0;
        a.profit += r.profit || 0;
        a.oneOffSales += (r.sales || 0) - rec;
        if (r.oy < a.first) a.first = r.oy;
        if (r.oy > a.last) a.last = r.oy;
        if (r.recRows) {
            a.recFirst = minStr(a.recFirst || r.oy, r.oy);
            a.recLast = maxStr(a.recLast || r.oy, r.oy);
        }
        if (rec > 0) {
            a.months += 1;
            a.active.add(r.oy);
            a.monthly[r.oy] = rec;
        }
        if (l3.has(r.oy)) a.last3 += rec;
        else if (p3.has(r.oy)) a.prev3 += rec;
    }
    const out: CustomerStat[] = [];
    for (const { recFirst, recLast, ...a } of acc.values()) {
        out.push({
            ...a,
            margin: ratio(a.profit, a.sales),
            trend: delta(a.last3, a.prev3),
            status: customerStatus(recFirst, recLast, a.last3, a.prev3, lastMonth, rules),
        });
    }
    return out.sort((x, y) => y.sales - x.sales);
}

function minStr(a: string, b: string): string {
    return a <= b ? a : b;
}

function maxStr(a: string, b: string): string {
    return a >= b ? a : b;
}
