import "server-only";

import { today as todayLocal, type IsoDate } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { pySum } from "@/server/core/round";
import { orgFilter, rows, type Orgs } from "@/server/core/sql";

import { resolvePeriod, type Period } from "./engine";
import { delta, metric, ym, type Metric } from "./pnl";

export type CashflowItem = {
    key: string;
    nomi: string | null;
    kirim: number;
    chiqim: number;
    sof: number;
    oldingiSof: number;
    ozgarish: number | null;
};

export type CashflowPage = {
    period: Period;
    kpi: { kirim: Metric; chiqim: Metric; sof: Metric } | null;
    monthly: { oy: string; kirim: number; chiqim: number; sof: number }[];
    items: CashflowItem[];
};

type Row = { month: string; item_key: string; item: string; inflow: number; outflow: number };

export function cashflowPage(db: Db, orgs: Orgs, dan: string | null | undefined, gacha: string | null | undefined, today: IsoDate = todayLocal(), compare: "prev" | "yoy" = "prev"): CashflowPage {
    const [cond, params] = orgFilter(orgs);
    const list = rows<Row>(db, `SELECT month, item_key, item, inflow, outflow FROM finance_cashflow WHERE org_key != ''${cond}`, params);

    const byMonth = new Map<string, [number, number]>();
    for (const r of list) {
        let m = byMonth.get(ym(r.month));
        if (!m) byMonth.set(ym(r.month), (m = [0, 0]));
        m[0] += r.inflow;
        m[1] += r.outflow;
    }
    const months = [...byMonth.keys()].sort();
    const per = resolvePeriod(months, dan, gacha, ym(today), 3, compare);
    if (!per.months.length) return { period: per, kpi: null, monthly: [], items: [] };

    const total = (lo: string, hi: string): [number, number] => {
        const picked = [...byMonth].filter(([m]) => lo <= m && m <= hi).map(([, v]) => v);
        return [pySum(picked.map((v) => v[0])), pySum(picked.map((v) => v[1]))];
    };
    const [cin, cout] = total(per.dan!, per.gacha!);
    const [pin, pout] = total(per.prevDan!, per.prevGacha!);

    const items = new Map<string, [string, number, number, number, number]>();
    for (const r of list) {
        const m = ym(r.month);
        let it = items.get(r.item_key);
        if (!it) items.set(r.item_key, (it = [r.item, 0, 0, 0, 0]));
        if (per.dan! <= m && m <= per.gacha!) {
            it[1] += r.inflow;
            it[2] += r.outflow;
        } else if (per.prevDan! <= m && m <= per.prevGacha!) {
            it[3] += r.inflow;
            it[4] += r.outflow;
        }
    }
    const itemRows: CashflowItem[] = [...items]
        .filter(([, [, i, o, pi, po]]) => i || o || pi || po)
        .map(([key, [name, i, o, pi, po]]) => ({ key: key || "-", nomi: name || null, kirim: i, chiqim: o, sof: i - o, oldingiSof: pi - po, ozgarish: delta(i - o, pi - po) }));
    itemRows.sort((a, b) => b.kirim + b.chiqim - (a.kirim + a.chiqim));

    return {
        period: per,
        kpi: { kirim: metric(cin, pin), chiqim: metric(cout, pout), sof: metric(cin - cout, pin - pout) },
        monthly: months.map((m) => {
            const [i, o] = byMonth.get(m)!;
            return { oy: m, kirim: i, chiqim: o, sof: i - o };
        }),
        items: itemRows,
    };
}

export type FlowNode = { key: string; nomi: string | null; amount: number };

export function cashflowSources(page: CashflowPage): { period: Period; kirim: number; chiqim: number; sof: number; sources: FlowNode[]; targets: FlowNode[] } {
    const node = (r: CashflowItem, amount: number): FlowNode => ({ key: r.key, nomi: r.nomi, amount });
    const kirim = page.kpi?.kirim.value ?? 0;
    const chiqim = page.kpi?.chiqim.value ?? 0;
    return {
        period: page.period,
        kirim,
        chiqim,
        sof: kirim - chiqim,
        sources: page.items.filter((r) => r.kirim > 0).map((r) => node(r, r.kirim)).sort((a, b) => b.amount - a.amount),
        targets: page.items.filter((r) => r.chiqim > 0).map((r) => node(r, r.chiqim)).sort((a, b) => b.amount - a.amount),
    };
}
