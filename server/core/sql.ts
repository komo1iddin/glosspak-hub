import "server-only";

import type { Db } from "./db/connection";

export type Row = Record<string, unknown>;
export type Orgs = string[] | null;
export type Params = Record<string, unknown>;

function bindable(v: unknown): unknown {
    if (v === undefined) return null;
    if (typeof v === "boolean") return v ? 1 : 0;
    return v;
}

export function stmt(sqlText: string, params: Params = {}): { sql: string; params: Params } {
    let text = sqlText;
    const out: Params = {};
    for (const [k, v] of Object.entries(params)) {
        const re = new RegExp(`:${k}(?![A-Za-z0-9_])`, "g");
        if (Array.isArray(v)) {
            const names = v.map((_, i) => `${k}_${i}`);
            text = text.replace(re, names.length ? `(${names.map((n) => `:${n}`).join(", ")})` : "(SELECT NULL WHERE 0)");
            v.forEach((item, i) => (out[`${k}_${i}`] = bindable(item)));
        } else if (re.test(text)) {
            out[k] = bindable(v);
        }
    }
    return { sql: text, params: out };
}

export function rows<T extends Row = Row>(db: Db, sqlText: string, params: Params = {}): T[] {
    const s = stmt(sqlText, params);
    return db.$client.prepare(s.sql).all(s.params) as T[];
}

export function one<T = unknown>(db: Db, sqlText: string, params: Params = {}): T | null {
    const s = stmt(sqlText, params);
    const r = db.$client.prepare(s.sql).raw(true).get(s.params) as unknown[] | undefined;
    return (r?.[0] as T | undefined) ?? null;
}

export function exec(db: Db, sqlText: string, params: Params = {}): { changes: number; lastInsertRowid: number | bigint } {
    const s = stmt(sqlText, params);
    return db.$client.prepare(s.sql).run(s.params);
}

export function orgFilter(orgs: Orgs | undefined, column = "org_key"): [string, Params] {
    return orgs == null ? ["", {}] : [` AND ${column} IN :orgs`, { orgs: [...orgs] }];
}

export type Goods = { kategoriya: string | null; kod: string | null };

export function goods(kategoriya?: string | null, kod?: string | null): Goods {
    return { kategoriya: kategoriya || null, kod: kod || null };
}

export function hasGoods(g: Goods | null | undefined): boolean {
    return Boolean(g && (g.kategoriya || g.kod));
}

export function goodsFilter(g: Goods | null | undefined, kat = "kategoriya", kod = "kod"): [string, Params] {
    let cond = "";
    const params: Params = {};
    if (g?.kategoriya) {
        cond += ` AND ${kat} = :g_kat`;
        params.g_kat = g.kategoriya;
    }
    if (g?.kod) {
        cond += ` AND ${kod} = :g_kod`;
        params.g_kod = g.kod;
    }
    return [cond, params];
}

export function casefold(s: string): string {
    return s.toLowerCase().replace(/ß/g, "ss");
}

export function search<T extends Row>(items: T[], q: string | null | undefined, keys: string[] = ["kod", "nomi"]): T[] {
    if (!q) return items;
    const needle = casefold(q.trim());
    return items.filter((r) => keys.some((k) => casefold(String(r[k] || "")).includes(needle)));
}
