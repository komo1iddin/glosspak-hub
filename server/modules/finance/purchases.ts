import "server-only";

import { today as todayLocal, type IsoDate } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { pySum } from "@/server/core/round";
import { orgFilter, rows, type Orgs } from "@/server/core/sql";

import { priceChange, resolvePeriod, type Period, type PriceChange } from "./engine";
import { metric, ym, type Metric } from "./pnl";

export type PurchaseRow = PriceChange & {
    key: string;
    kod: string;
    nomi: string | null;
    kategoriya: string | null;
    miqdor: number;
    summa: number;
    oldingiSumma: number;
};

export type PurchasesPage = {
    period: Period;
    kpi: {
        summa: Metric;
        mahsulotlar: Metric;
        narxTasiri: number;
        narxTasiriUlush: number | null;
    } | null;
    monthly: { oy: string; summa: number }[];
    rows: PurchaseRow[];
};

type Row = { month: string; product_key: string; qty: number; amount: number };
type Product = { key: string; code: string; name: string; category: string };

export function purchasesPage(db: Db, orgs: Orgs, dan: string | null | undefined, gacha: string | null | undefined, today: IsoDate = todayLocal(), compare: "prev" | "yoy" = "prev"): PurchasesPage {
    const [cond, params] = orgFilter(orgs);
    const list = rows<Row>(db, `SELECT month, product_key, qty, amount FROM finance_purchases WHERE org_key != ''${cond}`, params);

    const byMonth = new Map<string, number>();
    for (const r of list) byMonth.set(ym(r.month), (byMonth.get(ym(r.month)) ?? 0) + r.amount);
    const months = [...byMonth.keys()].sort();
    const per = resolvePeriod(months, dan, gacha, ym(today), 3, compare);
    if (!per.months.length) return { period: per, kpi: null, monthly: [], rows: [] };

    const acc = new Map<string, [number, number, number, number]>();
    for (const r of list) {
        const m = ym(r.month);
        const inCur = per.dan! <= m && m <= per.gacha!;
        const inPrev = !inCur && per.prevDan! <= m && m <= per.prevGacha!;
        if (!inCur && !inPrev) continue;
        let a = acc.get(r.product_key);
        if (!a) acc.set(r.product_key, (a = [0, 0, 0, 0]));
        if (inCur) {
            a[0] += r.qty;
            a[1] += r.amount;
        } else {
            a[2] += r.qty;
            a[3] += r.amount;
        }
    }
    const names = new Map<string, Product>();
    if (acc.size) {
        for (const p of rows<Product>(db, "SELECT key, code, name, category FROM products WHERE key IN :keys", { keys: [...acc.keys()] })) names.set(p.key, p);
    }

    const out: PurchaseRow[] = [];
    for (const [key, [qty, amount, pqty, pamount]] of acc) {
        if (!(qty || amount || pamount)) continue;
        const p = names.get(key);
        out.push({
            key,
            kod: p ? p.code : "",
            nomi: p ? p.name : null,
            kategoriya: p ? p.category || null : "",
            miqdor: qty,
            summa: amount,
            oldingiSumma: pamount,
            ...priceChange(qty, amount, pqty, pamount),
        });
    }
    out.sort((a, b) => b.summa - a.summa);

    const cur = pySum(out.map((r) => r.summa));
    const prev = pySum(out.map((r) => r.oldingiSumma));
    const effect = pySum(out.map((r) => r.tasir ?? 0));
    return {
        period: per,
        kpi: {
            summa: metric(cur, prev),
            mahsulotlar: metric(out.filter((r) => r.summa > 0).length, out.filter((r) => r.oldingiSumma > 0).length),
            narxTasiri: effect,
            narxTasiriUlush: cur ? effect / cur : null,
        },
        monthly: months.map((m) => ({ oy: m, summa: byMonth.get(m)! })),
        rows: out,
    };
}
