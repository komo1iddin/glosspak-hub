import "server-only";

import type { Db } from "@/server/core/db";
import { rows } from "@/server/core/sql";

import type { Filters } from "./filters";

export type OpenMonth = {
    month: string;
    dan: string;
    gacha: string;
    prevDan: string;
    prevGacha: string;
};

export function openMonth(db: Db): OpenMonth | null {
    const r = rows<{ period: string; start: string; end: string }>(
        db,
        `SELECT period, start, "end" FROM analytics_sales_window GROUP BY period, start, "end"`,
    );
    const cur = r.find((x) => x.period === "joriy");
    const prev = r.find((x) => x.period === "oldingi");
    if (!cur || !prev) return null;
    return { month: cur.start.slice(0, 7), dan: cur.start, gacha: cur.end, prevDan: prev.start, prevGacha: prev.end };
}

export function isOpenSelection(open: OpenMonth | null, dan?: string | null, gacha?: string | null): open is OpenMonth {
    return Boolean(open && dan === open.month && gacha === open.month);
}

export function withOpenMonthDb(db: Db): Db {
    const client = new Proxy(db.$client, {
        get(target, prop) {
            if (prop === "prepare") return (sql: string) => target.prepare(sql.replace(/\bv_sales\b/g, "v_analytics_sales_open"));
            const v = Reflect.get(target, prop, target);
            return typeof v === "function" ? v.bind(target) : v;
        },
    });
    return Object.create(db, { $client: { value: client } }) as Db;
}

export function scopedToPeriod(db: Db, f: Filters): { db: Db; f: Filters; open: OpenMonth | null } {
    const open = openMonth(db);
    if (!isOpenSelection(open, f.dan, f.gacha)) return { db, f, open: null };
    return { db: withOpenMonthDb(db), f: { ...f, compare: "prev" }, open };
}
