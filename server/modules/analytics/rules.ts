import { z } from "zod";

export interface AnalyticsRules {
    abcAShare: number;
    abcBShare: number;
    excessMonths: number;
    topN: number;
    lowMarginN: number;
    historyMonths: number;
    refreshMonths: number;
    customerLostMonths: number;
    customerNewMonths: number;
    customerDeclinePct: number;
    cohortMonths: number;
    categoryChartN: number;
    oneOffCategories: readonly string[];
    nonSellerEmployees: readonly string[];
    planExcludeEmployees: readonly string[];
    planIncludeEmployees: readonly string[];
    lostSalesBaseMonths: number;
    lostSalesPeriodMonths: number;
}

export const ANALYTICS_DEFAULTS: AnalyticsRules = Object.freeze({
    abcAShare: 0.8,
    abcBShare: 0.95,
    excessMonths: 6,
    topN: 10,
    lowMarginN: 30,
    historyMonths: 24,
    refreshMonths: 2,
    customerLostMonths: 2,
    customerNewMonths: 2,
    customerDeclinePct: 0.3,
    cohortMonths: 12,
    categoryChartN: 5,
    oneOffCategories: [],
    nonSellerEmployees: [],
    planExcludeEmployees: [],
    planIncludeEmployees: [],
    lostSalesBaseMonths: 3,
    lostSalesPeriodMonths: 6,
});

export interface DailyRules {
    workdays: readonly number[];
    refreshDays: number;
}

export const DAILY_DEFAULTS: DailyRules = Object.freeze({ workdays: [1, 2, 3, 4, 5, 6], refreshDays: 5 });

const int = z.coerce.number().pipe(z.number().finite()).transform(Math.trunc);
const num = z.coerce.number().pipe(z.number().finite());
const section = <T extends z.ZodRawShape>(shape: T) => z.preprocess((v) => v ?? {}, z.object(shape).partial());

export const analyticsYamlSchema = z.preprocess(
    (v) => v ?? {},
    z.object({
        abc: section({ a_share: num, b_share: num }),
        stock: section({ excess_months: num }),
        lists: section({ top_n: int, low_margin_n: int, category_chart_n: int }),
        history: section({ months: int, refresh_months: int }),
        customers: section({ lost_months: int, new_months: int, decline_pct: num, cohort_months: int }),
        one_off: section({
            categories: z
                .array(z.unknown())
                .nullish()
                .transform((v) => (v ?? []).map((x) => String(x).trim()).filter(Boolean)),
        }),
        sellers: section({
            not_sellers: z
                .array(z.unknown())
                .nullish()
                .transform((v) => (v ?? []).map((x) => String(x).trim()).filter(Boolean)),
        }),
        plan: section({
            exclude_employees: z.array(z.unknown()).nullish().transform((v) => (v ?? []).map((x) => String(x).trim()).filter(Boolean)),
            include_employees: z.array(z.unknown()).nullish().transform((v) => (v ?? []).map((x) => String(x).trim()).filter(Boolean)),
        }),
        lost_sales: section({ base_months: int, period_months: int }),
        daily: section({ workdays: z.array(int), refresh_days: int }),
    }),
);

export function parseAnalyticsRules(raw: unknown): AnalyticsRules {
    const y = analyticsYamlSchema.parse(raw);
    const d = ANALYTICS_DEFAULTS;
    const abc = y.abc ?? {};
    const ls = y.lists ?? {};
    const hist = y.history ?? {};
    const cu = y.customers ?? {};
    const lost = y.lost_sales ?? {};
    const rules: AnalyticsRules = {
        abcAShare: abc.a_share ?? d.abcAShare,
        abcBShare: abc.b_share ?? d.abcBShare,
        excessMonths: y.stock?.excess_months ?? d.excessMonths,
        topN: ls.top_n ?? d.topN,
        lowMarginN: ls.low_margin_n ?? d.lowMarginN,
        historyMonths: hist.months ?? d.historyMonths,
        refreshMonths: hist.refresh_months ?? d.refreshMonths,
        customerLostMonths: cu.lost_months ?? d.customerLostMonths,
        customerNewMonths: cu.new_months ?? d.customerNewMonths,
        customerDeclinePct: cu.decline_pct ?? d.customerDeclinePct,
        cohortMonths: cu.cohort_months ?? d.cohortMonths,
        categoryChartN: ls.category_chart_n ?? d.categoryChartN,
        oneOffCategories: y.one_off?.categories ?? [],
        nonSellerEmployees: y.sellers?.not_sellers ?? [],
        planExcludeEmployees: y.plan?.exclude_employees ?? [],
        planIncludeEmployees: y.plan?.include_employees ?? [],
        lostSalesBaseMonths: lost.base_months ?? d.lostSalesBaseMonths,
        lostSalesPeriodMonths: lost.period_months ?? d.lostSalesPeriodMonths,
    };
    if (rules.historyMonths < 1 || rules.refreshMonths < 0) {
        throw new Error("analytics.yaml: history.months >= 1, refresh_months >= 0 bo'lishi kerak");
    }
    if (!(0 < rules.abcAShare && rules.abcAShare < rules.abcBShare && rules.abcBShare <= 1)) {
        throw new Error("analytics.yaml: 0 < abc.a_share < abc.b_share <= 1 bo'lishi kerak");
    }
    return rules;
}

export function parseDailyRules(raw: unknown): DailyRules {
    const daily = analyticsYamlSchema.parse(raw).daily ?? {};
    return {
        workdays: daily.workdays ?? DAILY_DEFAULTS.workdays,
        refreshDays: daily.refresh_days ?? DAILY_DEFAULTS.refreshDays,
    };
}
