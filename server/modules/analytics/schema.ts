import { sql } from "drizzle-orm";
import { index, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

const now = sql`(CURRENT_TIMESTAMP)`;

export const salesFacts = sqliteTable(
    "sales_facts",
    {
        month: text("month").notNull(),
        productKey: text("product_key", { length: 36 }).notNull(),
        customerKey: text("customer_key", { length: 36 }).notNull(),
        employeeKey: text("employee_key", { length: 36 }).notNull(),
        departmentKey: text("department_key", { length: 36 }).notNull(),
        orgKey: text("org_key", { length: 36 }).notNull().default(""),
        qty: real("qty").notNull().default(0),
        amount: real("amount").notNull().default(0),
        cost: real("cost").notNull().default(0),
    },
    (t) => [
        primaryKey({ columns: [t.month, t.productKey, t.customerKey, t.employeeKey, t.departmentKey, t.orgKey] }),
        index("ix_sales_facts_product_key").on(t.productKey),
        index("ix_sales_facts_customer_key").on(t.customerKey),
    ],
);

export const stockMonthly = sqliteTable(
    "stock_monthly",
    {
        productKey: text("product_key", { length: 36 }).notNull(),
        month: text("month").notNull(),
        orgKey: text("org_key", { length: 36 }).notNull().default(""),
        qty: real("qty").notNull().default(0),
    },
    (t) => [primaryKey({ columns: [t.productKey, t.month, t.orgKey] })],
);

export const analyticsDailySales = sqliteTable(
    "analytics_daily_sales",
    {
        day: text("day").notNull(),
        orgKey: text("org_key", { length: 36 }).notNull(),
        productKey: text("product_key", { length: 36 }).notNull().default(""),
        amount: real("amount").notNull().default(0),
        cost: real("cost").notNull().default(0),
        syncedAt: text("synced_at").notNull().default(now),
    },
    (t) => [primaryKey({ columns: [t.day, t.orgKey, t.productKey] })],
);

export const analyticsSalesPlan = sqliteTable(
    "analytics_sales_plan",
    {
        month: text("month").notNull(),
        orgKey: text("org_key", { length: 36 }).notNull(),
        employeeKey: text("employee_key", { length: 36 }).notNull().default(""),
        amount: real("amount").notNull().default(0),
        updatedBy: text("updated_by", { length: 64 }).notNull().default(""),
        updatedAt: text("updated_at").notNull().default(now),
    },
    (t) => [primaryKey({ columns: [t.month, t.orgKey, t.employeeKey] })],
);

export const analyticsSalesWindow = sqliteTable(
    "analytics_sales_window",
    {
        period: text("period", { length: 8 }).notNull(),
        productKey: text("product_key", { length: 36 }).notNull(),
        customerKey: text("customer_key", { length: 36 }).notNull(),
        employeeKey: text("employee_key", { length: 36 }).notNull(),
        departmentKey: text("department_key", { length: 36 }).notNull(),
        orgKey: text("org_key", { length: 36 }).notNull().default(""),
        start: text("start").notNull(),
        end: text("end").notNull(),
        qty: real("qty").notNull().default(0),
        amount: real("amount").notNull().default(0),
        cost: real("cost").notNull().default(0),
    },
    (t) => [primaryKey({ columns: [t.period, t.productKey, t.customerKey, t.employeeKey, t.departmentKey, t.orgKey] })],
);
