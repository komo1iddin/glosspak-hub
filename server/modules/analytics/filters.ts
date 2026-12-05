import "server-only";

import type { Db } from "@/server/core/db";
import { defaultOrgNames } from "@/server/core/settings";
import { goods, type Goods, type Orgs } from "@/server/core/sql";
import { orgKeys } from "@/server/core/system";

import type { Slice } from "./cube";
import type { Compare } from "./periods";

export type Filters = {
    orgs: Orgs;
    dan?: string | null;
    gacha?: string | null;
    goods?: Goods | null;
    compare?: Compare;
};

export type Drill = Pick<Slice, "kategoriya" | "mijoz" | "xodim" | "masul" | "bolim" | "guruh" | "kod">;

export type FilterParams = {
    org?: string | readonly string[] | null;
    dan?: string | null;
    gacha?: string | null;
    tkat?: string | null;
    tkod?: string | null;
    sol?: string | null;
};

export function resolveFilters(db: Db, p: FilterParams = {}): Filters {
    const picked = (typeof p.org === "string" ? [p.org] : [...(p.org ?? [])]).filter(Boolean);
    return {
        orgs: picked.length ? picked : orgKeys(db, defaultOrgNames()),
        dan: p.dan || null,
        gacha: p.gacha || null,
        goods: goods(p.tkat, p.tkod),
        compare: p.sol === "yil" ? "yoy" : "prev",
    };
}

export function sliceOf(f: Filters, drill: Drill = {}): Slice {
    return { ...drill, orgs: f.orgs, goods: f.goods ?? null };
}
