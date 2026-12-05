import "server-only";

import type { Source } from "@/server/connectors/protocol";
import { addDays, monthStart, type IsoDate } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { one, orgFilter, rows, type Orgs } from "@/server/core/sql";

import { pnlPage } from "./pnl";
import { debts } from "./queries";
import type { FinanceRules } from "./rules";
import { runFinanceSync } from "./sync";

export function monthEnds(n: number, today: IsoDate): IsoDate[] {
    const out: IsoDate[] = [];
    let end = addDays(monthStart(today), -1);
    for (let i = 0; i < n; i++) {
        out.unshift(end);
        end = addDays(monthStart(end), -1);
    }
    return out;
}

export type BackfillDay = { day: IsoDate; skipped: boolean; cash: number; receivables: number; payables: number; stock: number | null };

export async function backfillBalances(
    db: Db,
    source: Source,
    rules: FinanceRules,
    days: IsoDate[],
    opts: { force?: boolean; stockAt?: (day: IsoDate) => Promise<number>; say?: (line: string) => void } = {},
): Promise<BackfillDay[]> {
    const out: BackfillDay[] = [];
    for (const day of days) {
        const have = one<number>(db, "SELECT COUNT(*) FROM finance_receivables WHERE as_of = :day", { day }) ?? 0;
        if (have > 0 && !opts.force) {
            out.push({ day, skipped: true, cash: 0, receivables: 0, payables: 0, stock: null });
            opts.say?.(`${day}: bor, o'tkazildi`);
            continue;
        }
        const r = await runFinanceSync(db, source, day, rules);
        const stock = opts.stockAt ? await opts.stockAt(day) : null;
        out.push({ day, skipped: false, cash: r.cash_rows, receivables: r.receivable_rows, payables: r.payable_rows, stock });
        opts.say?.(`${day}: pul ${r.cash_rows} hisob, mijoz qarzi ${r.receivable_rows}, yetkazib beruvchiga qarz ${r.payable_rows}${stock === null ? "" : `, ombor ${stock}`} qator`);
    }
    return out;
}

export type WorkingCapitalPoint = { day: IsoDate; dso: number | null; dio: number | null; dpo: number | null; ccc: number | null };

const sumDebt = (db: Db, table: "finance_receivables" | "finance_payables", orgs: Orgs, rules: FinanceRules, day: IsoDate) => debts(db, table, orgs, rules, day)[1].reduce((s, r) => s + r.qarz, 0);

export function workingCapitalHistory(db: Db, orgs: Orgs, rules: FinanceRules): WorkingCapitalPoint[] {
    const days = rows<{ d: string }>(db, "SELECT MAX(as_of) AS d FROM finance_receivables GROUP BY substr(as_of, 1, 7) ORDER BY d").map((r) => r.d);
    return days.map((day) => workingCapitalAt(db, orgs, rules, day)).filter((p): p is WorkingCapitalPoint => p !== null);
}

export function daysOf(balance: number, flow: number, days: number): number {
    return balance / (flow / days);
}

export function workingCapitalAt(db: Db, orgs: Orgs, rules: FinanceRules, day: IsoDate): WorkingCapitalPoint | null {
    const [cond, params] = orgFilter(orgs);
    const p = pnlPage(db, orgs, null, null, day);
    const k = p.kpi;
    if (!k || !(k.sotuv.value > 0)) return null;
    const span = p.period.months.reduce((n, m) => n + new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate(), 0);
    const cogs = k.sotuv.value - k.yalpi.value;
    const ar = sumDebt(db, "finance_receivables", orgs, rules, day);
    const hasAp = (one<number>(db, "SELECT COUNT(*) FROM finance_payables WHERE as_of = :day", { day }) ?? 0) > 0;
    const ap = hasAp ? sumDebt(db, "finance_payables", orgs, rules, day) : null;
    const hasStock = (one<number>(db, "SELECT COUNT(*) FROM stock_snapshots WHERE as_of = :day", { day }) ?? 0) > 0;
    const inv = hasStock ? (one<number>(db, `SELECT COALESCE(SUM(cost), 0) FROM stock_snapshots WHERE as_of = :day${cond}`, { day, ...params }) ?? 0) : null;
    const dso = daysOf(ar, k.sotuv.value, span);
    const dpo = ap !== null && cogs > 0 ? daysOf(ap, cogs, span) : null;
    const dio = inv !== null && cogs > 0 ? daysOf(inv, cogs, span) : null;
    return { day, dso, dio, dpo, ccc: dpo !== null && dio !== null ? dso + dio - dpo : null };
}

export type BalancePoint = { day: IsoDate; cash: number; receivables: number; overdue: number; payables: number; payablesOverdue: number };

export function balanceHistory(db: Db, orgs: Orgs, rules: FinanceRules): BalancePoint[] {
    const days = rows<{ d: string }>(db, "SELECT MAX(as_of) AS d FROM finance_receivables GROUP BY substr(as_of, 1, 7) ORDER BY d").map((r) => r.d);
    const [cond, params] = orgFilter(orgs);
    return days.map((day) => {
        const recv = debts(db, "finance_receivables", orgs, rules, day)[1];
        const pay = debts(db, "finance_payables", orgs, rules, day)[1];
        return {
            day,
            cash: one<number>(db, `SELECT COALESCE(SUM(amount), 0) FROM finance_cash WHERE as_of = :day${cond}`, { day, ...params }) ?? 0,
            receivables: recv.reduce((s, r) => s + r.qarz, 0),
            overdue: recv.reduce((s, r) => s + r.muddatiOtgan, 0),
            payables: pay.reduce((s, r) => s + r.qarz, 0),
            payablesOverdue: pay.reduce((s, r) => s + r.muddatiOtgan, 0),
        };
    });
}
