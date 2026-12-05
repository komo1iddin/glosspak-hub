import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

const now = sql`(CURRENT_TIMESTAMP)`;

export const financeCash = sqliteTable(
    "finance_cash",
    {
        asOf: text("as_of").notNull(),
        orgKey: text("org_key", { length: 36 }).notNull(),
        accountKey: text("account_key", { length: 36 }).notNull(),
        currency: text("currency", { length: 16 }).notNull(),
        account: text("account", { length: 255 }).notNull().default(""),
        kind: text("kind", { length: 8 }).notNull().default("bank"),
        amount: real("amount").notNull().default(0),
        amountCur: real("amount_cur").notNull().default(0),
        syncedAt: text("synced_at").notNull().default(now),
    },
    (t) => [primaryKey({ columns: [t.asOf, t.orgKey, t.accountKey, t.currency] })],
);

export const financePnl = sqliteTable(
    "finance_pnl",
    {
        month: text("month").notNull(),
        orgKey: text("org_key", { length: 36 }).notNull(),
        accountKey: text("account_key", { length: 36 }).notNull(),
        account: text("account", { length: 255 }).notNull().default(""),
        kind: text("kind", { length: 16 }).notNull(),
        amount: real("amount").notNull().default(0),
        syncedAt: text("synced_at").notNull().default(now),
    },
    (t) => [primaryKey({ columns: [t.month, t.orgKey, t.accountKey] })],
);

export const financeCashflow = sqliteTable(
    "finance_cashflow",
    {
        month: text("month").notNull(),
        orgKey: text("org_key", { length: 36 }).notNull(),
        itemKey: text("item_key", { length: 36 }).notNull(),
        item: text("item", { length: 255 }).notNull().default(""),
        inflow: real("inflow").notNull().default(0),
        outflow: real("outflow").notNull().default(0),
        syncedAt: text("synced_at").notNull().default(now),
    },
    (t) => [primaryKey({ columns: [t.month, t.orgKey, t.itemKey] })],
);

export const financePurchases = sqliteTable(
    "finance_purchases",
    {
        month: text("month").notNull(),
        orgKey: text("org_key", { length: 36 }).notNull(),
        productKey: text("product_key", { length: 36 }).notNull(),
        qty: real("qty").notNull().default(0),
        amount: real("amount").notNull().default(0),
        syncedAt: text("synced_at").notNull().default(now),
    },
    (t) => [primaryKey({ columns: [t.month, t.orgKey, t.productKey] })],
);

const debtColumns = () => ({
    asOf: text("as_of").notNull(),
    orgKey: text("org_key", { length: 36 }).notNull(),
    debt: real("debt").notNull().default(0),
    advance: real("advance").notNull().default(0),
    age0: real("age_0").notNull().default(0),
    age1: real("age_1").notNull().default(0),
    age2: real("age_2").notNull().default(0),
    age3: real("age_3").notNull().default(0),
    syncedAt: text("synced_at").notNull().default(now),
});

export const financeReceivables = sqliteTable(
    "finance_receivables",
    { partnerKey: text("customer_key", { length: 36 }).notNull(), ...debtColumns() },
    (t) => [primaryKey({ columns: [t.partnerKey, t.asOf, t.orgKey] })],
);

export const financePayables = sqliteTable(
    "finance_payables",
    { partnerKey: text("supplier_key", { length: 36 }).notNull(), ...debtColumns() },
    (t) => [primaryKey({ columns: [t.partnerKey, t.asOf, t.orgKey] })],
);

export const financePromises = sqliteTable(
    "finance_promises",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        customerKey: text("customer_key", { length: 36 }).notNull(),
        promisedOn: text("promised_on").notNull(),
        amount: real("amount"),
        note: text("note", { length: 255 }).notNull().default(""),
        createdBy: text("created_by", { length: 64 }).notNull(),
        createdAt: text("created_at").notNull().default(now),
        cancelledAt: text("cancelled_at"),
    },
    (t) => [index("ix_finance_promises_customer").on(t.customerKey, t.promisedOn)],
);

export const financeCustomerFlags = sqliteTable("finance_customer_flags", {
    customerKey: text("customer_key", { length: 36 }).primaryKey(),
    flag: text("flag", { length: 16 }).notNull(),
    until: text("until"),
    note: text("note", { length: 255 }).notNull().default(""),
    setBy: text("set_by", { length: 64 }).notNull(),
    setAt: text("set_at").notNull().default(now),
});

export const financeCreditLimits = sqliteTable("finance_credit_limits", {
    customerKey: text("customer_key", { length: 36 }).primaryKey(),
    limitAmount: real("limit_amount").notNull(),
    setBy: text("set_by", { length: 64 }).notNull(),
    setAt: text("set_at").notNull().default(now),
});
