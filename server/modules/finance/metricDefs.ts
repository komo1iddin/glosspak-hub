import "server-only";

import { monthLastDay, orgsOf } from "@/server/core/metrics/scope";
import type { DimId, MetricContext, MetricDef, MetricPart } from "@/server/core/metrics/types";
import { one, rows } from "@/server/core/sql";

import { PERMISSION, RECEIVABLES } from "./access";
import { workingCapitalAt } from "./history";
import { loadRules } from "./jobs";
import { debts, type DebtRow } from "./queries";

const DEBT_DIMS: readonly DimId[] = ["org", "mijoz", "guruh", "masul"];

function snapshotDay(ctx: MetricContext): string | null {
    return one<string>(ctx.db, "SELECT MAX(as_of) FROM finance_receivables WHERE as_of <= :end", { end: monthLastDay(ctx.to) });
}

function debtPart(ctx: MetricContext, value: (r: DebtRow) => number): MetricPart {
    const day = snapshotDay(ctx);
    if (!day) return { total: null, rows: ctx.by ? [] : undefined };
    let list = debts(ctx.db, "finance_receivables", orgsOf(ctx), loadRules(), day)[1];
    const needManager = ctx.by === "masul" || ctx.filter.masul != null;
    const manager = new Map<string, { key: string; name: string | null }>();
    if (needManager && list.length) {
        for (const c of rows<{ key: string; mk: string; mn: string | null }>(
            ctx.db,
            "SELECT c.key, c.manager_key AS mk, e.name AS mn FROM customers c LEFT JOIN employees e ON e.key = c.manager_key WHERE c.key IN :keys",
            { keys: list.map((r) => r.key) },
        )) {
            manager.set(c.key, { key: c.mk, name: c.mn });
        }
    }
    const f = ctx.filter;
    list = list.filter((r) => (!f.mijoz || r.key === f.mijoz) && (!f.guruh || r.guruh === f.guruh) && (!f.masul || (manager.get(r.key)?.key ?? "") === f.masul));
    const total = list.reduce((a, r) => a + value(r), 0);
    if (!ctx.by || ctx.by === "org") {
        if (ctx.by !== "org") return { total };
        const orgs = orgsOf(ctx) ?? rows<{ key: string }>(ctx.db, "SELECT DISTINCT org_key AS key FROM finance_receivables WHERE as_of = :day", { day }).map((r) => r.key);
        return {
            total,
            rows: orgs.map((o) => ({
                key: o,
                name: one<string>(ctx.db, "SELECT name FROM organizations WHERE key = :o", { o }),
                value: debtPart({ ...ctx, by: null, filter: { ...ctx.filter, org: o } }, value).total,
            })),
        };
    }
    const acc = new Map<string, { key: string; name: string | null; value: number }>();
    for (const r of list) {
        const [key, name] = ctx.by === "mijoz" ? [r.key, r.nomi] : ctx.by === "guruh" ? [r.guruh, r.guruh] : [manager.get(r.key)?.key ?? "", manager.get(r.key)?.name ?? null];
        const a = acc.get(key) ?? { key, name, value: 0 };
        a.value += value(r);
        acc.set(key, a);
    }
    return { total, rows: [...acc.values()].filter((r) => r.value !== 0) };
}

function dso(ctx: MetricContext): MetricPart {
    const day = snapshotDay(ctx);
    if (!day) return { total: null };
    return { total: workingCapitalAt(ctx.db, orgsOf(ctx), loadRules(), day)?.dso ?? null };
}

export function metricDefs(): MetricDef[] {
    return [
        {
            id: "receivables",
            unit: "sum",
            definition: "Customers' debt in so'm on the last saved day of the window (1C settlements register): per customer and organisation, debt minus that customer's advance, only what remains owed.",
            dims: DEBT_DIMS,
            additive: true,
            pointInTime: true,
            permission: [PERMISSION, RECEIVABLES],
            ownScope: true,
            compute: (ctx) => debtPart(ctx, (r) => r.qarz),
        },
        {
            id: "overdue_receivables",
            unit: "sum",
            definition: "The overdue part of customers' debt (older than the company's payment term, config/modules/finance.yaml) on the last saved day of the window.",
            dims: DEBT_DIMS,
            additive: true,
            pointInTime: true,
            permission: [PERMISSION, RECEIVABLES],
            ownScope: true,
            compute: (ctx) => debtPart(ctx, (r) => r.muddatiOtgan),
        },
        {
            id: "dso",
            unit: "days",
            definition: "Days of sales outstanding on the last saved day of the window: receivables / (sales of the 3 closed months before that day / their days).",
            dims: ["org"],
            additive: false,
            pointInTime: true,
            permission: PERMISSION,
            compute: dso,
        },
    ];
}
