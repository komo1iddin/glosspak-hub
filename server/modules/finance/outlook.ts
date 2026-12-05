import { pyRound, pySum } from "@/server/core/round";

export const DAYS_PER_MONTH = 30;

export type CashMonth = readonly [month: string, moneyIn: number, moneyOut: number];

export interface OutlookDebts {
    receivable?: number;
    receivableOverdue?: number;
    payable?: number;
    payableOverdue?: number;
}

export interface Outlook {
    estimate: true;
    days: number;
    cashNow: number;
    monthsAveraged: string[];
    avgMonthIn: number;
    avgMonthOut: number;
    avgMonthNet: number;
    projectedCash: number;
    enough: boolean;
    daysCashLasts: number | null;
    receivable: number;
    receivableOverdue: number;
    payable: number;
    payableOverdue: number;
    method: { code: "cash_outlook_average"; months: number; days: number; daysPerMonth: number };
}

export function outlook(cashNow: number, months: readonly CashMonth[], days: number, debts: OutlookDebts = {}): Outlook {
    if (days <= 0) throw new Error("days musbat bo'lishi kerak");
    const n = months.length;
    const avgIn = n ? pySum(months.map((m) => m[1])) / n : 0;
    const avgOut = n ? pySum(months.map((m) => m[2])) / n : 0;
    const netMonth = avgIn - avgOut;
    const projected = cashNow + (netMonth * days) / DAYS_PER_MONTH;
    let daysLeft: number | null = null;
    if (netMonth < 0) {
        daysLeft = cashNow > 0 ? Math.trunc(cashNow / (-netMonth / DAYS_PER_MONTH)) : 0;
    }
    const { receivable = 0, receivableOverdue = 0, payable = 0, payableOverdue = 0 } = debts;
    return {
        estimate: true,
        days,
        cashNow: pyRound(cashNow, 2),
        monthsAveraged: months.map((m) => m[0]),
        avgMonthIn: pyRound(avgIn, 2),
        avgMonthOut: pyRound(avgOut, 2),
        avgMonthNet: pyRound(netMonth, 2),
        projectedCash: pyRound(projected, 2),
        enough: projected >= 0,
        daysCashLasts: daysLeft,
        receivable: pyRound(receivable, 2),
        receivableOverdue: pyRound(receivableOverdue, 2),
        payable: pyRound(payable, 2),
        payableOverdue: pyRound(payableOverdue, 2),
        method: { code: "cash_outlook_average", months: n, days, daysPerMonth: DAYS_PER_MONTH },
    };
}
