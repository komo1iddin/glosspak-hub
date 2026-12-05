import "server-only";

import { addDays, type IsoDate } from "@/server/core/dates";
import { MappingError } from "@/server/core/errors";

import { aggregate, type CashFlowRecord, type CashRecord, type DebtRecord, type PnlKind, type PnlRecord, type QtyRecord } from "../protocol";
import type { ODataClient } from "./client";
import { KEYS, need, type DebtMap, type Mapping } from "./mapping";
import * as queries from "./queries";
import { EMPTY_GUID, keyOf, num, qtyRows, str } from "./rows";

export type FinanceCache = {
    flowNames?: [items: Map<string, string>, internalKeys: Set<string>];
    accounts?: Map<string, [name: string, kind: string]>;
};

type Ctx = {
    client: ODataClient;
    m: Mapping;
    cache: FinanceCache;
    condition(orgField: string | null | undefined): string | null;
};

async function names(ctx: Ctx, entities: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const entity of entities) {
        for (const r of await ctx.client.getAll(entity, { select: ["Ref_Key", "Description"], orderBy: "Ref_Key" })) {
            out.set(keyOf(r, "Ref_Key"), str(r, "Description").trim());
        }
    }
    return out;
}

export async function cash(ctx: Ctx, asOf: IsoDate): Promise<CashRecord[]> {
    const c = need(ctx.m.finance?.cash, "finance.cash", KEYS.cash);
    const path = queries.balancePath(c.register, "Balance", asOf, c.extra_params, ctx.condition(c.org_field));
    const accounts = await names(ctx, c.account_catalogs);
    const currencies = await names(ctx, [c.currency_catalog]);
    const out: CashRecord[] = [];
    for (const r of await ctx.client.getAll(path)) {
        const amount = num(r, c.amount_field);
        const cur = num(r, c.amount_cur_field);
        if (!amount && !cur) continue;
        const account = str(r, c.account_field);
        out.push({
            orgKey: str(r, c.org_field, EMPTY_GUID),
            accountKey: account,
            account: accounts.get(account) ?? "",
            kind: r[c.kind_field] === c.cash_kind ? "naqd" : "bank",
            currency: currencies.get(str(r, c.currency_field)) ?? "",
            amount,
            amountCur: cur,
        });
    }
    return out;
}

export async function debts(ctx: Ctx, c: DebtMap, asOf: IsoDate, days: number[]): Promise<DebtRecord[]> {
    const cond = ctx.condition(c.org_field);
    const acc = new Map<string, { org: string; cust: string; a: number[] }>();
    for (let i = 0; i < days.length; i++) {
        const path = queries.turnoversPath(c.register, "BalanceAndTurnovers", addDays(asOf, -(days[i] - 1)), asOf, c.extra_params, cond);
        for (const r of await ctx.client.getAll(path)) {
            const customer = str(r, c.customer_field);
            if (!customer || customer === EMPTY_GUID) continue;
            const org = str(r, c.org_field, EMPTY_GUID);
            const id = `${org}\u0000${customer}`;
            const e = acc.get(id) ?? { org, cust: customer, a: [0, 0, ...days.map(() => 0)] };
            acc.set(id, e);
            const isDebt = r[c.type_field] === c.debt_type;
            if (i === 0) e.a[isDebt ? 0 : 1] += num(r, c.balance_field);
            if (isDebt) e.a[2 + i] += num(r, c.receipt_field);
        }
    }
    return [...acc.values()]
        .filter((e) => e.a[0] || e.a[1])
        .map((e) => ({ orgKey: e.org, customerKey: e.cust, debt: e.a[0], advance: Math.abs(e.a[1]), receipts: e.a.slice(2) }));
}

export async function purchases(ctx: Ctx, start: IsoDate, end: IsoDate): Promise<QtyRecord[]> {
    const c = need(ctx.m.finance?.purchases, "finance.purchases", KEYS.purchases);
    const path = queries.turnoversPath(c.register, "Turnovers", start, end, c.extra_params, ctx.condition(c.org_field));
    return aggregate(qtyRows(await ctx.client.getAll(path), c.product_field, c.qty_field, c.amount_field, null, c.org_field));
}

export async function cashFlow(ctx: Ctx, start: IsoDate, end: IsoDate): Promise<CashFlowRecord[]> {
    const c = need(ctx.m.finance?.cashflow, "finance.cashflow", KEYS.cashflow);
    if (!ctx.cache.flowNames) {
        const ops = await names(ctx, [c.operation_catalog]);
        const internal = new Set(c.internal_operations ?? []);
        const items = await names(ctx, [c.item_catalog]);
        ctx.cache.flowNames = [items, new Set([...ops].filter(([, name]) => internal.has(name)).map(([k]) => k))];
    }
    const [items, internalKeys] = ctx.cache.flowNames;
    const path = queries.turnoversPath(c.register, "Turnovers", start, end, c.extra_params, ctx.condition(c.org_field));
    const totals = new Map<string, CashFlowRecord>();
    for (const r of await ctx.client.getAll(path)) {
        if (internalKeys.has(str(r, c.operation_field))) continue;
        const org = str(r, c.org_field, EMPTY_GUID);
        const item = str(r, c.item_field);
        const id = `${org}\u0000${item}`;
        const t = totals.get(id) ?? { orgKey: org, itemKey: item, item: items.get(item) ?? "", inflow: 0, outflow: 0 };
        t.inflow += num(r, c.inflow_field);
        t.outflow += num(r, c.outflow_field);
        totals.set(id, t);
    }
    return [...totals.values()].filter((t) => t.inflow || t.outflow);
}

async function pnlAccounts(ctx: Ctx): Promise<Map<string, [string, string]>> {
    if (!ctx.cache.accounts) {
        const p = need(ctx.m.finance?.pnl, "finance.pnl", KEYS.pnl);
        const a = p.accounts;
        const kindOf = new Map<unknown, string>();
        for (const [kind, types] of Object.entries(p.kinds)) {
            if (!Array.isArray(types)) throw new MappingError(`odata_mapping.yaml: 'finance.pnl.kinds.${kind}' ro'yxat bo'lishi kerak`);
            for (const t of types) kindOf.set(t, kind);
        }
        const rows = await ctx.client.getAll(a.entity, { select: ["Ref_Key", "Description", a.type_field], orderBy: "Ref_Key" });
        ctx.cache.accounts = new Map(rows.map((r) => [keyOf(r, "Ref_Key"), [str(r, "Description").trim(), kindOf.get(r[a.type_field]) ?? ""]]));
    }
    return ctx.cache.accounts;
}

export async function incomeExpenses(ctx: Ctx, start: IsoDate, end: IsoDate): Promise<PnlRecord[]> {
    const p = need(ctx.m.finance?.pnl, "finance.pnl", KEYS.pnl);
    const accounts = await pnlAccounts(ctx);
    const path = queries.turnoversPath(p.register, "Turnovers", start, end, p.extra_params, ctx.condition(p.org_field));
    const totals = new Map<string, { org: string; acc: string; net: number }>();
    for (const r of await ctx.client.getAll(path)) {
        const org = str(r, p.org_field, EMPTY_GUID);
        const acc = str(r, p.account_field);
        const id = `${org}\u0000${acc}`;
        const t = totals.get(id) ?? { org, acc, net: 0 };
        t.net = t.net + num(r, p.income_field) - num(r, p.expense_field);
        totals.set(id, t);
    }
    const out: PnlRecord[] = [];
    for (const { org, acc, net } of totals.values()) {
        const [name, mapped] = accounts.get(acc) ?? ["", ""];
        const kind = (mapped || (net > 0 ? "other_income" : "other_expense")) as PnlKind;
        const sign = kind === "revenue" || kind === "other_income" ? 1 : -1;
        if (net) out.push({ orgKey: org, accountKey: acc, account: name, kind, amount: sign * net });
    }
    return out;
}
