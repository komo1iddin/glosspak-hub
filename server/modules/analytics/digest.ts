import "server-only";

import { addDays } from "@/server/core/dates";
import { moneyShort, percent, signedPercent } from "@/server/core/format";
import { translator } from "@/server/core/i18n";
import type { DigestContext, HubEvent } from "@/server/core/registry";

import { loadAnalytics, loadDailyRules } from "./config";
import { dailyAmounts, thisMonth } from "./daily";
import { aClassOutProducts, homeAlerts } from "./queries/home";

export function digest(ctx: DigestContext): string[] {
    const t = translator(ctx.locale);
    const k = (key: string, values: Record<string, string | number> = {}) => t(`modules.analytics.digest.${key}`, values);
    const m = (v: number | null | undefined) => moneyShort(v, ctx.locale);
    const yesterday = addDays(ctx.asOf, -1);
    const out: string[] = [];
    const sold = dailyAmounts(ctx.db, ctx.orgs)[yesterday];
    out.push(sold ? k("yesterday", { sum: m(sold) }) : k("yesterdayNone"));
    const month = thisMonth(ctx.db, ctx.orgs, loadDailyRules(), ctx.asOf);
    if (month.kunlar > 0) {
        out.push(month.ozgarish !== null ? k("mtd", { sum: m(month.sotuv), change: signedPercent(month.ozgarish) }) : k("mtdPlain", { sum: m(month.sotuv) }));
        if (month.prognoz !== null) out.push(k("forecast", { sum: m(month.prognoz) }));
        if (month.reja) out.push(k("plan", { done: percent(month.reja.bajarildi, 0), plan: m(month.reja.reja) }));
    }
    for (const a of homeAlerts(ctx.db, { orgs: ctx.orgs }, loadAnalytics())) {
        if (a.code === "customers_declining" || a.code === "negative_stock") continue;
        const names = a.items?.length ? a.items.slice(0, 3).map((i) => i.nomi).join(", ") : "";
        out.push(k(`alert.${a.code}`, { count: a.count, sum: m(a.amount ?? 0), names }));
    }
    return out;
}

export const events = {
    kinds: [{ kind: "a_class_out" }],
    list(ctx: DigestContext): HubEvent[] {
        const t = translator(ctx.locale);
        return aClassOutProducts(ctx.db, { orgs: ctx.orgs }, loadAnalytics()).map((p) => ({
            kind: "a_class_out",
            key: `a_class_out:${p.kod}`,
            text: t("modules.analytics.digest.event.a_class_out", { name: p.nomi, kod: p.kod }),
        }));
    },
};
