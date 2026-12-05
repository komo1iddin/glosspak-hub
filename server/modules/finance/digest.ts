import "server-only";

import { moneyShort } from "@/server/core/format";
import { translator } from "@/server/core/i18n";
import type { DigestContext, HubEvent } from "@/server/core/registry";

import { PERMISSION } from "./access";
import { home } from "./home";
import { loadRules } from "./jobs";
import { overview } from "./queries";

export function digest(ctx: DigestContext): string[] {
    if (!ctx.perms.has(PERMISSION)) return [];
    const rules = loadRules();
    if (!rules.digest) return [];
    const h = home(ctx.db, ctx.orgs, rules, ctx.asOf);
    if (!h.asOf) return [];
    const t = translator(ctx.locale);
    const k = (key: string, values: Record<string, string | number> = {}) => t(`modules.finance.digest.${key}`, values);
    const m = (v: number | null | undefined) => moneyShort(v, ctx.locale);
    const overdue = h.alerts.find((a) => a.code === "overdue_receivables");
    return [
        k("cash", { sum: m(h.kpi.cash) }),
        overdue ? k("debtOverdue", { sum: m(h.kpi.debt), overdue: m(h.kpi.overdue), count: overdue.count }) : k("debt", { sum: m(h.kpi.debt) }),
        k("payable", { sum: m(h.kpi.payable) }),
    ];
}

export const events = {
    kinds: [{ kind: "overdue", permission: PERMISSION }],
    list(ctx: DigestContext): HubEvent[] {
        if (!ctx.perms.has(PERMISSION)) return [];
        const rules = loadRules();
        const t = translator(ctx.locale);
        return overview(ctx.db, ctx.orgs, rules)
            .rows.filter((r) => r.muddatiOtgan >= rules.alertOverdueMin)
            .map((r) => ({
                kind: "overdue",
                key: `overdue:${r.key}`,
                text: t("modules.finance.digest.event.overdue", { name: r.nomi ?? r.key, sum: moneyShort(r.muddatiOtgan, ctx.locale), days: rules.overdueDays }),
            }));
    },
};
