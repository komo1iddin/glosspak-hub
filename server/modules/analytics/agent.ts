import "server-only";

import type { AgentTool, AgentView, ToolContext } from "@/server/core/registry";
import { pyRound } from "@/server/core/round";

import { loadAnalytics } from "./config";
import { CUSTOMER_STATUS_LEGACY, CUSTOMER_STATUSES, type CustomerStatus } from "./customerStatus";
import { lostSales, salesChange } from "./queries/ai";
import { customerStats } from "./queries/customers";
import type { AnalyticsRules } from "./rules";

const MAX_LIST = 100;
const MONTH = { anyOf: [{ type: "string", description: "month as YYYY-MM" }, { type: "null" }] };
const INT = { anyOf: [{ type: "integer" }, { type: "null" }] };

const PRODUCT = {
    kod: "product code (product link)",
    kategoriya: "product category (category link)",
    eron: "1 = a Koala product (imported from Iran, see the Koala order plan)",
};
const ORG = { org_key: "legal entity key", organizatsiya: "legal entity name (the company has several)" };
const ONE_OFF =
    "1 = a one-off good (equipment such as ROBOPAC machines: a customer buys it once, a second purchase is " +
    "not expected); 0 = recurring goods (film, bags ...). Analyse them apart: a one-off sale last month and " +
    "none this month is not a lost customer or a real decline";

const scope = (ctx: ToolContext) => ({ orgs: ctx.orgs, goods: ctx.goods });
const limit = (args: Record<string, unknown>, fallback = 20) => Math.max(1, Math.min(Math.trunc(Number(args.limit) || fallback), MAX_LIST));
const r2 = (v: number) => pyRound(v, 2);

const STATUS_BY_LABEL = new Map(CUSTOMER_STATUSES.map((s) => [CUSTOMER_STATUS_LEGACY[s], s] as const));

function statusRules(r: AnalyticsRules): Record<string, string> {
    const pct = `${Math.round(r.customerDeclinePct * 100)}%`;
    return {
        "Yo'qolgan": `bought before, nothing in the last ${r.customerLostMonths} months`,
        Yangi: `first purchase within the last ${r.customerNewMonths} months`,
        Pasaymoqda: `last 3 months below the 3 months before by more than ${pct}`,
        "O'smoqda": `last 3 months above the 3 months before by more than ${pct}`,
        Faol: "the rest",
        "Bir martalik": "bought only one-off goods (equipment); no repeat purchase is expected - not a lost customer",
    };
}

function customerStatus(ctx: ToolContext, args: Record<string, unknown>) {
    const rules = loadAnalytics();
    const [rows, last] = customerStats(ctx.db, { orgs: ctx.orgs, goods: ctx.goods }, rules);
    const summary = CUSTOMER_STATUSES.map((st) => {
        const of = rows.filter((r) => r.status === st);
        return {
            status: CUSTOMER_STATUS_LEGACY[st],
            customers: of.length,
            sales_last3: r2(of.reduce((a, r) => a + r.last3, 0)),
            sales_prev3: r2(of.reduce((a, r) => a + r.prev3, 0)),
        };
    });
    const out: Record<string, unknown> = { last_month: last, rules: statusRules(rules), summary };
    const status: CustomerStatus | undefined = typeof args.status === "string" ? STATUS_BY_LABEL.get(args.status) : undefined;
    if (args.status) {
        const picked = rows.filter((r) => r.status === status).sort((x, y) => -(x.prev3 + x.last3 || x.sales) + (y.prev3 + y.last3 || y.sales));
        out.customers = picked.slice(0, limit(args)).map((r) => ({
            key: r.key, nomi: r.nomi, guruh: r.guruh, sales: r2(r.sales), profit: r2(r.profit), first: r.first, last: r.last, months: r.months,
            last3: r2(r.last3), prev3: r2(r.prev3), one_off_sales: r2(r.oneOffSales), margin: r.margin, trend: r.trend, status: CUSTOMER_STATUS_LEGACY[r.status],
        }));
        out.customers_total = picked.length;
    }
    return out;
}

function lostSalesEstimate(ctx: ToolContext, args: Record<string, unknown>) {
    const rules = loadAnalytics();
    const str = (v: unknown) => (typeof v === "string" && v ? v : null);
    const r = lostSales(ctx.db, scope(ctx), rules, { dan: str(args.dan), gacha: str(args.gacha) });
    if (!r.period.length) return { estimate: true, products: [], note: "sotuv ma'lumoti yo'q" };
    return {
        estimate: true,
        period: r.period,
        method:
            "a month counts as empty when its month-end stock is 0; lost = the product's normal month " +
            `(average over months with stock, at least ${rules.lostSalesBaseMonths}) minus what it still ` +
            "sold that month; an upper-side estimate",
        total_lost_sales: r.totalLostSales,
        total_lost_profit: r.totalLostProfit,
        products_total: r.productsTotal,
        products: r.products.slice(0, limit(args)),
    };
}

function salesChangeTool(ctx: ToolContext, args: Record<string, unknown>) {
    const str = (v: unknown) => (typeof v === "string" && v ? v : null);
    const mode = args.mode === "months" ? "months" : "window";
    const res = salesChange(ctx.db, scope(ctx), loadAnalytics(), {
        mode, aDan: str(args.a_dan), aGacha: str(args.a_gacha), bDan: str(args.b_dan), bGacha: str(args.b_gacha), top: Number(args.top) || null,
    });
    if ("error" in res) return { error: "sotuv ma'lumoti yo'q" };
    const note =
        mode === "window"
            ? "A = this month to yesterday, B = the same days of last month. In windows this short 'lost' / 'new' customers " +
              "mostly mean purchase TIMING (bought on other days); before calling a customer lost, check customer_status or its months in v_sales"
            : "full months";
    return { ...res, periods: { a: res.periods.a, b: res.periods.b, note } };
}

export function tools(): AgentTool[] {
    return [
        {
            kind: "tool",
            name: "sales_change",
            description:
                "WHY sales changed between two periods, split exactly (every part adds up to the total change): one-off goods " +
                "(equipment, bought once) vs recurring goods; for recurring goods - lost / new / grown / declined customers " +
                "(with the biggest of each), per category volume vs price vs goods that appeared / disappeared, and per " +
                "employee. mode='window' (default): this month to yesterday vs the same days of last month - use it for " +
                "'last month' / 'this month' comparisons while the month is running. mode='months': full months " +
                "(a_dan..a_gacha vs b_dan..b_gacha, YYYY-MM; nulls = last full month vs the one before, B of the same length " +
                "right before A). Start every 'why did sales change' answer with this tool, then dig with sql_query.",
            parameters: {
                type: "object",
                properties: { mode: { anyOf: [{ type: "string", enum: ["window", "months"] }, { type: "null" }] }, a_dan: MONTH, a_gacha: MONTH, b_dan: MONTH, b_gacha: MONTH, top: INT },
                required: ["mode", "a_dan", "a_gacha", "b_dan", "b_gacha", "top"],
                additionalProperties: false,
            },
            run: salesChangeTool,
        },
        {
            kind: "tool",
            name: "customer_status",
            description:
                "Customers by status under the company's own rules (the customers page; statuses count only recurring goods, " +
                "a customer of one-off equipment only is 'Bir martalik', not lost): Yangi, O'smoqda, Faol, Pasaymoqda, " +
                "Yo'qolgan (lost). Returns the rules, a summary per status (count, sales in the last 3 months and the 3 " +
                "before) and, when `status` is given, those customers (biggest first) with their history totals, first and " +
                "last month. Use it for lost / declining / new customer questions instead of writing the rule in SQL.",
            parameters: {
                type: "object",
                properties: { status: { anyOf: [{ type: "string", enum: CUSTOMER_STATUSES.map((s) => CUSTOMER_STATUS_LEGACY[s]) }, { type: "null" }] }, limit: INT },
                required: ["status", "limit"],
                additionalProperties: false,
            },
            run: customerStatus,
        },
        {
            kind: "tool",
            name: "lost_sales_estimate",
            description:
                "ESTIMATE of sales lost because a product ran out of stock, per product, for a period of months " +
                "('YYYY-MM'; null = the last months by the company's setting). Returns the method, totals and the " +
                "products with the biggest loss. Say in the answer that it is an estimate and how it is counted.",
            parameters: { type: "object", properties: { dan: MONTH, gacha: MONTH, limit: INT }, required: ["dan", "gacha", "limit"], additionalProperties: false },
            run: lostSalesEstimate,
        },
    ];
}

export function entries(): (AgentTool | AgentView)[] {
    return [
        ...tools(),
        {
            kind: "view",
            name: "v_sales",
            description:
                "Monthly sales: one row = one product sold to one customer by one employee of one legal entity in one " +
                "month. The main view for sales, profit, customer and employee questions. Returns are negative rows.",
            columns: {
                oy: "month, first day as 'YYYY-MM-DD' text; finished months only - the running month is in v_analytics_daily_sales",
                ...PRODUCT,
                mijoz_key: "customer key (customer link)",
                mijoz: "customer",
                mijoz_guruh: "customer group from 1C",
                xodim_key: "responsible employee key (employee link)",
                xodim: "responsible employee (sales manager)",
                masul_key: "customer's account manager key: the employee assigned to the customer card in 1C (employee link)",
                masul: "customer's account manager: the employee who owns the customer relationship, whoever posted the document. Use it for 'sales by manager' questions; xodim is the person recorded on the document",
                bolim: "department",
                rasxod: "quantity sold",
                summa: "revenue in so'm, after discounts (discounts are not per row here; company-wide they may appear in v_finance_pnl as an expense item)",
                tannarx: "cost of the goods sold, so'm",
                foyda: "gross profit = summa - tannarx (before operating expenses)",
                bir_martalik: ONE_OFF,
                ...ORG,
            },
        },
        {
            kind: "view",
            name: "v_analytics_daily_sales",
            description:
                "Daily sales per product and legal entity, ONLY for the current and the previous month (no customers, " +
                "no quantities). It includes TODAY: the sales so far, as of the last copy from 1C (a partial day). Use it for the running month (v_sales has finished months only) and for exact 'days since the " +
                "last sale' within that window; for anything older use v_sales (monthly).",
            columns: { kun: "day 'YYYY-MM-DD'", ...PRODUCT, summa: "revenue, so'm", tannarx: "cost, so'm", foyda: "gross profit, so'm", ...ORG },
        },
        {
            kind: "view",
            name: "v_analytics_sales_window",
            description:
                "The running month vs the SAME DAYS of the previous month, with every sales dimension (customers, " +
                "employees, products). davr='joriy': 1st of this month to yesterday; davr='oldingi': 1st of last month " +
                "to the same day number. Use it whenever a question compares 'this month' or 'compared with last month' " +
                "while the month is still running - never compare a running month with a full month.",
            columns: {
                davr: "joriy (this month to yesterday) | oldingi (same days of last month)",
                dan: "window start",
                gacha: "window end (inclusive)",
                ...PRODUCT,
                mijoz_key: "customer key (customer link)",
                mijoz: "customer",
                xodim_key: "responsible employee key on the document (employee link)",
                xodim: "responsible employee on the document (can be a warehouse or office user, not the seller)",
                masul_key: "customer's account manager key: the employee on the customer card in 1C (employee link)",
                masul: "customer's account manager: the seller. Use it for 'sales by manager' questions, as in v_sales",
                rasxod: "quantity",
                summa: "revenue, so'm",
                tannarx: "cost, so'm",
                foyda: "gross profit, so'm",
                bir_martalik: ONE_OFF,
                ...ORG,
            },
        },
        {
            kind: "view",
            name: "v_stock_monthly",
            description: "Month-end stock: one row = one product at one legal entity at the end of one month.",
            columns: {
                kod: "product code",
                oy: "month, first day as 'YYYY-MM-DD'",
                ostatka: "quantity in stock at month end (a negative value means a receipt not posted yet in 1C; treat as 0)",
                ...ORG,
            },
        },
        {
            kind: "view",
            name: "v_product_stats",
            description:
                "One row per product, all legal entities together, over all synced months: totals, current stock and " +
                "how many months that stock covers.",
            columns: {
                ...PRODUCT,
                rasxod: "quantity sold over the synced months",
                summa: "revenue, so'm",
                tannarx: "cost, so'm",
                foyda: "gross profit, so'm",
                ostatka: "current stock quantity (latest snapshot)",
                birlik_tannarx: "average unit cost of the goods sold",
                ostatka_qiymati: "current stock value at 1C cost, so'm",
                zaxira_oy: "months of stock cover = stock / average monthly quantity sold",
            },
        },
    ];
}
