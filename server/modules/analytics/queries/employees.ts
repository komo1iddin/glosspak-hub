import "server-only";

import type { Db } from "@/server/core/db";
import { hasGoods, orgFilter, rows, type Goods, type Orgs } from "@/server/core/sql";

import { breakdown, kpi, monthly, period, where, type BreakdownRow, type Kpi, type MonthRow, type Slice } from "../cube";
import type { Compare, Period } from "../periods";

export type SellerBasis = "xodim" | "masul";

type EmployeeFilters = { orgs: Orgs; dan?: string | null; gacha?: string | null; goods?: Goods | null; compare?: Compare };

function plans(db: Db, months: string[], orgs: Orgs): Map<string, number> {
    const out = new Map<string, number>();
    if (!months.length) return out;
    const [oc, op] = orgFilter(orgs);
    for (const p of rows<{ employee_key: string; amount: number }>(
        db,
        `SELECT employee_key, amount FROM analytics_sales_plan WHERE employee_key != '' AND month >= :a AND month <= :b${oc}`,
        { a: `${months[0]}-01`, b: `${months[months.length - 1]}-01`, ...op },
    )) {
        out.set(p.employee_key, (out.get(p.employee_key) ?? 0) + p.amount);
    }
    return out;
}

export type EmployeeRow = {
    key: string;
    nomi: string | null;
    sotuv: number | null;
    foyda: number | null;
    marja: number | null;
    ulush: number | null;
    oldingi: number | null;
    ozgarish: number | null;
    mijozlar: number;
    mahsulotlar: number;
    reja: number | null;
    bajarildi: number | null;
};

export type EmployeeList = {
    period: Period;
    rows: EmployeeRow[];
    egalari: Record<string, string>;
    hasPlan: boolean;
};

export function employeeList(db: Db, f: EmployeeFilters, by: SellerBasis = "xodim"): EmployeeList {
    const keyCol = `${by}_key`;
    const per = period(db, f.dan, f.gacha, 3, f.compare);
    if (!per.months.length) return { period: per, rows: [], egalari: {}, hasPlan: false };
    const sl: Slice = { orgs: f.orgs, goods: f.goods };
    const [cond, p] = where(sl);
    const rng = { dan: `${per.dan}-01`, gacha: `${per.gacha}-01`, ...p };
    const counts = new Map(
        rows<{ key: string; mijozlar: number; mahsulotlar: number }>(
            db,
            `SELECT ${keyCol} AS key, COUNT(DISTINCT mijoz_key) AS mijozlar, COUNT(DISTINCT kod) AS mahsulotlar
             FROM v_sales WHERE oy >= :dan AND oy <= :gacha${cond} GROUP BY ${keyCol}`,
            rng,
        ).map((r) => [r.key, r]),
    );
    const planOf = hasGoods(f.goods) || by !== "xodim" ? new Map<string, number>() : plans(db, per.months, f.orgs);
    const out: EmployeeRow[] = breakdown(db, sl, per, by).map((b) => {
        const c = counts.get(b.key);
        const plan = planOf.get(b.key) ?? null;
        return {
            key: b.key, nomi: b.name, sotuv: b.sales, foyda: b.profit, marja: b.margin, ulush: b.share, oldingi: b.prevSales, ozgarish: b.delta,
            mijozlar: c?.mijozlar ?? 0, mahsulotlar: c?.mahsulotlar ?? 0, reja: plan, bajarildi: plan ? (b.sales || 0) / plan : null,
        };
    });
    const owners = new Map<string, [string, number]>();
    for (const r of rows<{ mijoz_key: string; xodim_key: string; summa: number | null }>(
        db,
        `SELECT mijoz_key, ${keyCol} AS xodim_key, SUM(summa) AS summa FROM v_sales
         WHERE oy >= :dan AND oy <= :gacha${cond} GROUP BY mijoz_key, ${keyCol}`,
        rng,
    )) {
        const cur = owners.get(r.mijoz_key);
        if (!cur || (r.summa || 0) > cur[1]) owners.set(r.mijoz_key, [r.xodim_key, r.summa || 0]);
    }
    return {
        period: per,
        rows: out,
        egalari: Object.fromEntries([...owners].map(([k, v]) => [k, v[0]])),
        hasPlan: planOf.size > 0,
    };
}

export type EmployeeCard = {
    key: string;
    nomi: string;
    period: Period;
    kpi: Kpi | null;
    monthly: MonthRow[];
    mijozlar: BreakdownRow[];
    mahsulotlar: BreakdownRow[];
    kategoriyalar?: BreakdownRow[];
};

export function employeeCard(db: Db, key: string, f: EmployeeFilters, by: SellerBasis = "xodim"): EmployeeCard | null {
    const name = rows<{ nomi: string | null }>(db, `SELECT MAX(${by}) AS nomi FROM v_sales WHERE ${by}_key = :k`, { k: key })[0].nomi;
    if (name === null) return null;
    const per = period(db, f.dan, f.gacha, 3, f.compare);
    const sl: Slice = { [by]: key, orgs: f.orgs, goods: f.goods };
    if (!per.months.length) return { key, nomi: name, period: per, kpi: null, monthly: [], mijozlar: [], mahsulotlar: [] };
    return {
        key,
        nomi: name,
        period: per,
        kpi: kpi(db, sl, per),
        monthly: monthly(db, sl, per.available[0], per.gacha!),
        mijozlar: breakdown(db, sl, per, "mijoz"),
        mahsulotlar: breakdown(db, sl, per, "mahsulot", 15),
        kategoriyalar: breakdown(db, sl, per, "kategoriya"),
    };
}
