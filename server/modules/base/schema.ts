import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

const now = sql`(CURRENT_TIMESTAMP)`;

export const products = sqliteTable(
    "products",
    {
        key: text("key", { length: 36 }).primaryKey(),
        code: text("code", { length: 64 }).notNull(),
        name: text("name", { length: 255 }).notNull(),
        unit: text("unit", { length: 64 }).notNull().default(""),
        category: text("category", { length: 128 }).notNull().default(""),
        syncedAt: text("synced_at").notNull().default(now),
    },
    (t) => [index("ix_products_category").on(t.category), index("ix_products_code").on(t.code)],
);

export const monthlyConsumption = sqliteTable(
    "monthly_consumption",
    {
        productKey: text("product_key", { length: 36 })
            .notNull()
            .references(() => products.key),
        month: text("month").notNull(),
        orgKey: text("org_key", { length: 36 }).notNull().default(""),
        qty: real("qty").notNull().default(0),
        amount: real("amount").notNull().default(0),
        cost: real("cost").notNull().default(0),
        syncedAt: text("synced_at").notNull().default(now),
    },
    (t) => [primaryKey({ columns: [t.productKey, t.month, t.orgKey] })],
);

export const stockSnapshots = sqliteTable(
    "stock_snapshots",
    {
        productKey: text("product_key", { length: 36 })
            .notNull()
            .references(() => products.key),
        asOf: text("as_of").notNull(),
        orgKey: text("org_key", { length: 36 }).notNull().default(""),
        qty: real("qty").notNull().default(0),
        cost: real("cost").notNull().default(0),
        syncedAt: text("synced_at").notNull().default(now),
    },
    (t) => [primaryKey({ columns: [t.productKey, t.asOf, t.orgKey] })],
);

export const customers = sqliteTable(
    "customers",
    {
        key: text("key", { length: 36 }).primaryKey(),
        code: text("code", { length: 64 }).notNull().default(""),
        name: text("name", { length: 255 }).notNull(),
        groupName: text("group_name", { length: 255 }).notNull().default(""),
        managerKey: text("manager_key", { length: 36 }).notNull().default(""),
    },
    (t) => [index("ix_customers_name").on(t.name)],
);

export const employees = sqliteTable("employees", {
    key: text("key", { length: 36 }).primaryKey(),
    name: text("name", { length: 255 }).notNull(),
});

export const departments = sqliteTable("departments", {
    key: text("key", { length: 36 }).primaryKey(),
    name: text("name", { length: 255 }).notNull(),
});

export const organizations = sqliteTable("organizations", {
    key: text("key", { length: 36 }).primaryKey(),
    name: text("name", { length: 255 }).notNull(),
});

export const syncedMonths = sqliteTable(
    "synced_months",
    {
        kind: text("kind", { length: 32 }).notNull(),
        month: text("month").notNull(),
        rows: integer("rows").notNull().default(0),
        syncedAt: text("synced_at").notNull().default(now),
    },
    (t) => [primaryKey({ columns: [t.kind, t.month] })],
);

export const customerNotes = sqliteTable(
    "base_customer_notes",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        customerKey: text("customer_key", { length: 36 }).notNull(),
        userId: integer("user_id").notNull(),
        text: text("text").notNull(),
        createdAt: text("created_at").notNull().default(now),
    },
    (t) => [index("base_customer_notes_customer").on(t.customerKey, t.createdAt)],
);
