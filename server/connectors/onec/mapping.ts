import "server-only";

import { MappingError } from "@/server/core/errors";
import { loadYaml } from "@/server/core/settings";

type Opt = string | null | undefined;

export type CatalogMap = {
    entity: string;
    key_field: string;
    name_field: string;
    code_field?: Opt;
    unit_field?: Opt;
    group_field?: Opt;
    manager_field?: Opt;
    group_entity?: Opt;
    group_filter?: Opt;
    filter?: Opt;
    category_split?: Record<string, Record<string, string>> | null;
};

export type ConsumptionMap = {
    register: string;
    virtual_table?: Opt;
    product_field: string;
    qty_field: string;
    amount_field?: Opt;
    cost_field?: Opt;
    extra_params?: Opt;
    org_field?: Opt;
};

export type StockMap = ConsumptionMap & { warehouse_field?: Opt; warehouse_keys?: string[] | null };

export type SalesFactsMap = {
    register: string;
    virtual_table?: Opt;
    extra_params?: Opt;
    qty_field: string;
    amount_field: string;
    cost_field: string;
    dimensions: { product: string; customer: string; employee: string; department: string; organization?: Opt };
};

export type DailySalesMap = { register: string; extra_params?: Opt; org_field: string; product_field?: Opt; amount_field: string; cost_field: string };

export type CashMap = {
    register: string;
    extra_params?: Opt;
    org_field: string;
    account_field: string;
    account_catalogs: string[];
    currency_field: string;
    currency_catalog: string;
    kind_field: string;
    cash_kind: string;
    amount_field: string;
    amount_cur_field: string;
};

export type DebtMap = {
    register: string;
    extra_params?: Opt;
    org_field: string;
    customer_field: string;
    type_field: string;
    debt_type: string;
    balance_field: string;
    receipt_field: string;
};

export type PurchasesMap = { register: string; extra_params?: Opt; org_field: string; product_field: string; qty_field: string; amount_field: string };

export type CashFlowMap = {
    register: string;
    extra_params?: Opt;
    org_field: string;
    item_field: string;
    item_catalog: string;
    operation_field: string;
    operation_catalog: string;
    internal_operations?: string[] | null;
    inflow_field: string;
    outflow_field: string;
};

export type PnlMap = {
    register: string;
    extra_params?: Opt;
    org_field: string;
    account_field: string;
    income_field: string;
    expense_field: string;
    accounts: { entity: string; type_field: string };
    kinds: Record<string, string[]>;
};

export type DocumentEntityMap = { entity: string; operation?: Opt; lines?: Opt; breakdown?: Opt; currency_field?: Opt; employee_field?: Opt };
export type DocumentsMap = {
    fields: { number: string; date: string; posted: string; deleted: string; version: string; operation: string; partner: string; org: string; employee: string; amount: string; currency: string; rate?: Opt; multiplicity?: Opt };
    line_fields: { product: string; qty: string; amount: string };
    kinds: Partial<Record<string, DocumentEntityMap[]>>;
    breakdown_fields?: { amount: string; rate: string; multiplicity: string; contract?: Opt; contract_catalog?: Opt; contract_currency?: Opt };
    base_currency?: { catalog: string; code: string };
};

export type Mapping = {
    products?: CatalogMap;
    consumption?: ConsumptionMap;
    stock?: StockMap;
    sales_facts?: SalesFactsMap;
    daily_sales?: DailySalesMap;
    catalogs?: Record<string, CatalogMap> | null;
    organizations?: { keys?: (string | number)[] | null } | null;
    finance?: { cash?: CashMap; receivables?: DebtMap; payables?: DebtMap; purchases?: PurchasesMap; cashflow?: CashFlowMap; pnl?: PnlMap };
    documents?: DocumentsMap;
};

export function loadMapping(): Mapping {
    return loadYaml("odata_mapping.yaml") as Mapping;
}

export function need<T>(value: T | null | undefined, name: string, keys: readonly string[] = []): T {
    if (value === null || value === undefined) throw new MappingError(`odata_mapping.yaml: '${name}' bloki yo'q`);
    if (typeof value !== "object" && keys.length) throw new MappingError(`odata_mapping.yaml: '${name}' blok bo'lishi kerak`);
    for (const k of keys) {
        const list = k.endsWith("[]");
        const path = list ? k.slice(0, -2) : k;
        const v = path.split(".").reduce<unknown>((o, p) => (o && typeof o === "object" ? (o as Record<string, unknown>)[p] : undefined), value);
        const ok = list ? Array.isArray(v) : v !== undefined && v !== null && v !== "";
        if (!ok) throw new MappingError(`odata_mapping.yaml: '${name}.${path}' ${list ? "ro'yxat bo'lishi kerak" : "yo'q"}`);
    }
    return value;
}

export const KEYS = {
    products: ["entity", "key_field", "code_field", "name_field"],
    catalog: ["entity", "key_field", "name_field"],
    qty: ["register", "product_field", "qty_field"],
    salesFacts: ["register", "qty_field", "amount_field", "cost_field", "dimensions.product", "dimensions.customer", "dimensions.employee", "dimensions.department"],
    dailySales: ["register", "org_field", "amount_field", "cost_field"],
    cash: ["register", "org_field", "account_field", "account_catalogs[]", "currency_field", "currency_catalog", "kind_field", "cash_kind", "amount_field", "amount_cur_field"],
    debt: ["register", "org_field", "customer_field", "type_field", "debt_type", "balance_field", "receipt_field"],
    purchases: ["register", "org_field", "product_field", "qty_field", "amount_field"],
    cashflow: ["register", "org_field", "item_field", "item_catalog", "operation_field", "operation_catalog", "inflow_field", "outflow_field"],
    pnl: ["register", "org_field", "account_field", "income_field", "expense_field", "accounts.entity", "accounts.type_field", "kinds"],
    documents: ["fields.number", "fields.date", "fields.posted", "fields.deleted", "fields.version", "fields.operation", "fields.partner", "fields.org", "fields.amount", "line_fields.product", "line_fields.qty", "line_fields.amount", "kinds"],
} as const;
