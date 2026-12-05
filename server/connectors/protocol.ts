import type { IsoDate } from "@/server/core/dates";

export type ProductRecord = {
    key: string;
    code: string;
    name: string;
    unit: string;
    group: string;
};

export type QtyRecord = {
    productKey: string;
    qty: number;
    amount: number;
    cost: number;
    orgKey: string;
};

export type RefRecord = { key: string; name: string; code: string; group: string; manager?: string };

export const DOCUMENT_KINDS = ["sale", "customer_return", "purchase", "supplier_return", "customer_payment"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export type DocumentVersion = { key: string; version: string; entity: string };
export type DocumentLineRecord = { lineNo: number; productKey: string; qty: number; amount: number };
export type DocumentRecord = {
    key: string;
    kind: DocumentKind;
    entity: string;
    number: string;
    date: string;
    orgKey: string;
    partnerKey: string;
    employeeKey: string;
    amount: number;
    currencyKey: string;
    rate: number;
    posted: boolean;
    deleted: boolean;
    version: string;
    lines: DocumentLineRecord[];
};

export type SalesFactRecord = {
    productKey: string;
    customerKey: string;
    employeeKey: string;
    departmentKey: string;
    qty: number;
    amount: number;
    cost: number;
    orgKey: string;
};

export type CashRecord = {
    orgKey: string;
    accountKey: string;
    account: string;
    kind: "naqd" | "bank";
    currency: string;
    amount: number;
    amountCur: number;
};

export type DebtRecord = {
    orgKey: string;
    customerKey: string;
    debt: number;
    advance: number;
    receipts: number[];
};

export type PnlKind = "revenue" | "cost" | "expense" | "other_income" | "other_expense";

export type PnlRecord = { orgKey: string; accountKey: string; account: string; kind: PnlKind; amount: number };

export type CashFlowRecord = { orgKey: string; itemKey: string; item: string; inflow: number; outflow: number };

export type OrgSalesRecord = { orgKey: string; amount: number; cost: number; productKey: string };

export interface Source {
    readonly name: string;

    products(): Promise<ProductRecord[]>;
    consumption(start: IsoDate, end: IsoDate): Promise<QtyRecord[]>;
    stock(asOf: IsoDate | null): Promise<QtyRecord[]>;

    customers(): Promise<RefRecord[]>;
    employees(): Promise<RefRecord[]>;
    departments(): Promise<RefRecord[]>;
    organizations(): Promise<RefRecord[]>;
    salesFacts(start: IsoDate, end: IsoDate): Promise<SalesFactRecord[]>;
    salesByOrg(start: IsoDate, end: IsoDate): Promise<OrgSalesRecord[]>;

    cash(asOf: IsoDate): Promise<CashRecord[]>;
    receivables(asOf: IsoDate, days: number[]): Promise<DebtRecord[]>;
    payables(asOf: IsoDate, days: number[]): Promise<DebtRecord[]>;
    cashFlow(start: IsoDate, end: IsoDate): Promise<CashFlowRecord[]>;
    purchases(start: IsoDate, end: IsoDate): Promise<QtyRecord[]>;
    incomeExpenses(start: IsoDate, end: IsoDate): Promise<PnlRecord[]>;

    documentVersions?(kind: DocumentKind, start: IsoDate, end: IsoDate): Promise<DocumentVersion[]>;
    documents?(kind: DocumentKind, items: readonly DocumentVersion[]): Promise<DocumentRecord[]>;
}

export function qtyRecord(productKey: string, qty: number, amount = 0, cost = 0, orgKey = ""): QtyRecord {
    return { productKey, qty, amount, cost, orgKey };
}

export function refRecord(key: string, name: string, code = "", group = "", manager = ""): RefRecord {
    return manager ? { key, name, code, group, manager } : { key, name, code, group };
}

export function aggregate(records: QtyRecord[]): QtyRecord[] {
    const totals = new Map<string, { productKey: string; orgKey: string; q: number; a: number; c: number }>();
    for (const r of records) {
        const k = `${r.productKey}\u0000${r.orgKey}`;
        const t = totals.get(k) ?? { productKey: r.productKey, orgKey: r.orgKey, q: 0, a: 0, c: 0 };
        t.q += r.qty;
        t.a += r.amount;
        t.c += r.cost;
        totals.set(k, t);
    }
    return [...totals.values()].map((t) => qtyRecord(t.productKey, t.q, t.a, t.c, t.orgKey));
}
