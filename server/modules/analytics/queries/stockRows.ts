import "server-only";

import type { Db } from "@/server/core/db";
import { one, rows, type Goods, type Orgs } from "@/server/core/sql";

import { abcClasses, type AbcClass } from "../abc";
import { loadAnalytics } from "../config";
import type { Filters } from "../filters";
import { search } from "../metrics";
import type { AnalyticsRules } from "../rules";
import { catFilter, consumptionMonths, productStats, type StockList } from "./catalog";

export type StockItem = {
    kod: string;
    nomi: string;
    kategoriya: string;
    eron: boolean;
    rasxod: number;
    summa: number;
    ostatka: number;
    ostatkaQiymati: number | null;
    zaxiraOy: number | null;
    oylikRasxod: number;
    oylikSumma: number;
    sinf: AbcClass | null;
    lists: StockList[];
};

export type StockAll = {
    asOf: string | null;
    months: string[];
    rows: StockItem[];
};

type Raw = Omit<StockItem, "eron" | "oylikRasxod" | "oylikSumma" | "sinf" | "lists"> & { eron: number | null };

export function listsOf(r: Pick<StockItem, "rasxod" | "ostatka" | "zaxiraOy">, rules: Pick<AnalyticsRules, "excessMonths">): StockList[] {
    const out: StockList[] = [];
    const q = r.ostatka || 0;
    if ((r.rasxod || 0) > 0 && q <= 0) out.push("outOfStock");
    if (q > 0 && !r.rasxod) out.push("dead");
    if (r.zaxiraOy !== null && r.zaxiraOy >= rules.excessMonths) out.push("excess");
    if (q < 0) out.push("negative");
    return out;
}

export function stockRows(db: Db, rules: AnalyticsRules, kategoriya: string | null, q: string | null, orgs: Orgs, g?: Goods | null): StockAll {
    const [gc, gp] = catFilter(null, g);
    const [ps, op] = productStats(orgs);
    const n = consumptionMonths(db) || 1;
    const raw = rows<Raw>(
        db,
        `SELECT kod, nomi, kategoriya, eron, rasxod, summa, ostatka, ostatka_qiymati AS ostatkaQiymati, zaxira_oy AS zaxiraOy
         FROM ${ps} WHERE 1=1${gc}`,
        { ...gp, ...op },
    );
    const abc = new Map(abcClasses(raw, rules).map((r) => [r.kod, r.sinf]));
    const items = raw
        .filter((r) => (r.ostatka || 0) !== 0 || (r.rasxod || 0) > 0 || (r.ostatkaQiymati || 0) !== 0)
        .filter((r) => !kategoriya || r.kategoriya === kategoriya)
        .map<StockItem>((r) => ({
            ...r,
            eron: Boolean(r.eron),
            rasxod: r.rasxod || 0,
            summa: r.summa || 0,
            ostatka: r.ostatka || 0,
            oylikRasxod: (r.rasxod || 0) / n,
            oylikSumma: (r.summa || 0) / n,
            sinf: abc.get(r.kod) ?? null,
            lists: listsOf(r, rules),
        }))
        .sort((a, b) => (b.ostatkaQiymati || 0) - (a.ostatkaQiymati || 0) || b.summa - a.summa || (a.kod < b.kod ? -1 : 1));
    return {
        asOf: one<string>(db, "SELECT MAX(as_of) FROM stock_snapshots"),
        months: [...new Set(rows<{ m: string }>(db, "SELECT DISTINCT month AS m FROM monthly_consumption ORDER BY month").map((r) => String(r.m).slice(0, 7)))],
        rows: search(items, q),
    };
}

export function stockAll(db: Db, f: Filters, opts: { kategoriya?: string | null; q?: string | null; rules?: AnalyticsRules } = {}): StockAll {
    return stockRows(db, opts.rules ?? loadAnalytics(), opts.kategoriya || null, opts.q || null, f.orgs, f.goods);
}
