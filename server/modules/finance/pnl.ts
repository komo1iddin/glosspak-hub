import "server-only";

import { today as todayLocal, type IsoDate } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { orgFilter, rows, type Orgs } from "@/server/core/sql";

import { KINDS, profit, resolvePeriod, type Kind, type Period, type ProfitLadder } from "./engine";

export function ratio(a: number, b: number): number | null {
    return b ? a / b : null;
}

export function delta(cur: number, prev: number): number | null {
    return prev ? (cur - prev) / Math.abs(prev) : null;
}

export type Metric = { value: number; prev: number; delta: number | null };

export function metric(cur: number, prev: number): Metric {
    return { value: cur, prev, delta: delta(cur, prev) };
}

export const ym = (d: string): string => d.slice(0, 7);

export type PnlMonthRow = { oy: string; sotuv: number; yalpi: number; rasxod: number; sof: number; sofMarja: number | null };
export type PnlStepKey = "sotuv" | "tannarx" | "yalpi" | "rasxod" | "boshqa" | "sof";
export type PnlStep = { key: PnlStepKey; amount: number; sign: 1 | -1; total: boolean };
export type PnlItem = {
    key: string;
    tur: Kind;
    nomi: string | null;
    summa: number;
    oldingi: number;
    ozgarish: number | null;
    ulush: number | null;
};

export type PnlPage = {
    period: Period;
    kpi: {
        sotuv: Metric;
        yalpi: Metric;
        rasxod: Metric;
        sof: Metric;
        yalpiMarja: { value: number | null; prev: number | null };
        sofMarja: { value: number | null; prev: number | null };
    } | null;
    monthly: PnlMonthRow[];
    steps: PnlStep[];
    items: PnlItem[];
};

type Row = { month: string; kind: Kind; account_key: string; account: string; amount: number };

export function pnlPage(db: Db, orgs: Orgs, dan: string | null | undefined, gacha: string | null | undefined, today: IsoDate = todayLocal(), compare: "prev" | "yoy" = "prev"): PnlPage {
    const [cond, params] = orgFilter(orgs);
    const list = rows<Row>(db, `SELECT month, kind, account_key, account, amount FROM finance_pnl WHERE kind IN :kinds${cond}`, { kinds: [...KINDS], ...params });

    const byMonth = new Map<string, Partial<Record<Kind, number>>>();
    for (const r of list) {
        let m = byMonth.get(ym(r.month));
        if (!m) byMonth.set(ym(r.month), (m = {}));
        m[r.kind] = (m[r.kind] ?? 0) + r.amount;
    }
    const months = [...byMonth.keys()].sort();
    const per = resolvePeriod(months, dan, gacha, ym(today), 3, compare);
    if (!per.months.length) return { period: per, kpi: null, monthly: [], steps: [], items: [] };

    const total = (lo: string, hi: string): ProfitLadder => {
        const t: Partial<Record<Kind, number>> = {};
        for (const [m, kinds] of byMonth) {
            if (lo <= m && m <= hi) for (const [k, v] of Object.entries(kinds) as [Kind, number][]) t[k] = (t[k] ?? 0) + v;
        }
        return profit(t);
    };
    const cur = total(per.dan!, per.gacha!);
    const prev = total(per.prevDan!, per.prevGacha!);
    const monthly = months.map((m) => {
        const p = profit(byMonth.get(m)!);
        return { oy: m, sotuv: p.revenue, yalpi: p.gross, rasxod: p.expense, sof: p.net, sofMarja: ratio(p.net, p.revenue) };
    });

    const items = new Map<string, [kind: Kind, key: string, name: string, cur: number, prev: number]>();
    for (const r of list) {
        const m = ym(r.month);
        const id = JSON.stringify([r.kind, r.account_key]);
        let it = items.get(id);
        if (!it) items.set(id, (it = [r.kind, r.account_key, r.account, 0, 0]));
        if (per.dan! <= m && m <= per.gacha!) it[3] += r.amount;
        else if (per.prevDan! <= m && m <= per.prevGacha!) it[4] += r.amount;
    }
    const itemRows: PnlItem[] = [...items.values()]
        .filter(([, , , c, p]) => c || p)
        .map(([kind, key, name, c, p]) => ({ key: `${kind}|${key}`, tur: kind, nomi: name || null, summa: c, oldingi: p, ozgarish: delta(c, p), ulush: ratio(c, cur.revenue) }));
    itemRows.sort((a, b) => KINDS.indexOf(a.tur) - KINDS.indexOf(b.tur) || b.summa - a.summa);

    return {
        period: per,
        kpi: {
            sotuv: metric(cur.revenue, prev.revenue),
            yalpi: metric(cur.gross, prev.gross),
            rasxod: metric(cur.expense, prev.expense),
            sof: metric(cur.net, prev.net),
            yalpiMarja: { value: ratio(cur.gross, cur.revenue), prev: ratio(prev.gross, prev.revenue) },
            sofMarja: { value: ratio(cur.net, cur.revenue), prev: ratio(prev.net, prev.revenue) },
        },
        monthly,
        steps: [
            { key: "sotuv", amount: cur.revenue, sign: 1, total: true },
            { key: "tannarx", amount: cur.cost, sign: -1, total: false },
            { key: "yalpi", amount: cur.gross, sign: 1, total: true },
            { key: "rasxod", amount: cur.expense, sign: -1, total: false },
            { key: "boshqa", amount: cur.other_income - cur.other_expense, sign: 1, total: false },
            { key: "sof", amount: cur.net, sign: 1, total: true },
        ],
        items: itemRows.filter((r) => r.tur !== "revenue"),
    };
}
