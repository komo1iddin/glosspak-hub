import type { Orgs } from "@/server/core/sql";

import type { MetricContext } from "./types";

export function orgsOf(ctx: Pick<MetricContext, "scope" | "filter">): Orgs {
    const pick = ctx.filter.org;
    if (!pick) return ctx.scope.orgs;
    return ctx.scope.orgs == null || ctx.scope.orgs.includes(pick) ? [pick] : [];
}

export function monthLastDay(ym: string): string {
    const y = Number(ym.slice(0, 4));
    const m = Number(ym.slice(5, 7));
    return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}
