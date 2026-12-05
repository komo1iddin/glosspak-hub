import "server-only";

import { monthStart } from "@/server/core/dates";
import { moneyShort, signedPercent } from "@/server/core/format";
import { translator } from "@/server/core/i18n";
import type { DigestContext } from "@/server/core/registry/types";

import { anomalies, contributors, periodChange, trendChange, type Contribution } from "./insights";
import { MetricError, runMetric, shiftMonth, visible } from "./query";
import type { MetricDef } from "./types";

const k = (ctx: DigestContext) => {
    const t = translator(ctx.locale);
    return (key: string, values: Record<string, string | number> = {}) => t(`hub.brief.${key}`, values);
};

const monthLabel = (ym: string) => `${ym.slice(5, 7)}.${ym.slice(0, 4)}`;

function names(list: readonly Contribution[] | readonly { name: string | null; value: number; usual: number }[], ctx: DigestContext): string {
    return list
        .map((x) => {
            const change = "change" in x ? x.change : x.value - x.usual;
            return `${x.name ?? "?"} (${change > 0 ? "+" : ""}${moneyShort(change, ctx.locale)})`;
        })
        .join(", ");
}

function attempt<T>(fn: () => T): T | null {
    try {
        return fn();
    } catch (e) {
        if (e instanceof MetricError) return null;
        throw e;
    }
}

export function catalogueBrief(ctx: DigestContext, all: readonly MetricDef[]): string[] {
    const own = ctx.scope ?? null;
    const scope = { orgs: ctx.orgs, goods: null, perms: ctx.perms, customersOf: own };
    const r = { db: ctx.db, defs: visible(all, ctx.perms, own != null), scope };
    const say = k(ctx);
    const out: string[] = [];
    const last = shiftMonth(monthStart(ctx.asOf).slice(0, 7), -1);
    const q = { metric: "sales", filter: null, from: last, to: last };

    const p = attempt(() => periodChange(r, q));
    if (p?.value != null) {
        const vs = [p.prev.delta != null ? say("vsPrev", { change: signedPercent(p.prev.delta) }) : "", p.yoy.delta != null ? say("vsYear", { change: signedPercent(p.yoy.delta) }) : ""].filter(Boolean).join(", ");
        out.push(say(own != null ? "monthOwn" : "month", { month: monthLabel(last), sum: moneyShort(p.value, ctx.locale), vs: vs || "-" }));
    }
    const c = attempt(() => contributors(r, { ...q, by: "mijoz", top: 2 }));
    if (c?.up.length) out.push(say("up", { names: names(c.up, ctx) }));
    if (c?.down.length) out.push(say("down", { names: names(c.down, ctx) }));
    const a = attempt(() => anomalies(r, { metric: "sales", filter: null, to: last, by: "mijoz", top: 3 }));
    if (a?.objects.length) out.push(say("unusual", { names: names(a.objects, ctx) }));
    const t = attempt(() => trendChange(r, { metric: "sales", filter: null, to: last }));
    if (t?.changed && t.before.direction && t.recent.direction) out.push(say("trend", { before: say(`dir.${t.before.direction}`), recent: say(`dir.${t.recent.direction}`) }));

    if (own == null) return out;
    const today = ctx.asOf.slice(0, 7);
    const debt = attempt(() => runMetric(ctx.db, r.defs, scope, { metric: "receivables", from: today, to: today }).total.value);
    const overdue = attempt(() => runMetric(ctx.db, r.defs, scope, { metric: "overdue_receivables", from: today, to: today }).total.value);
    if (debt != null) out.push(say("debt", { sum: moneyShort(debt, ctx.locale), overdue: moneyShort(overdue ?? 0, ctx.locale) }));
    return out;
}
