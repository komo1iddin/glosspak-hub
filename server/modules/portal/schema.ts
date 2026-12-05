import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { users } from "../../core/db/schema";

const now = sql`(CURRENT_TIMESTAMP)`;

export const portalScopes = sqliteTable(
    "portal_scopes",
    {
        userId: integer("user_id")
            .notNull()
            .references(() => users.id),
        category: text("category", { length: 128 }).notNull(),
        createdAt: text("created_at").notNull().default(now),
    },
    (t) => [primaryKey({ columns: [t.userId, t.category] }), index("ix_portal_scopes_category").on(t.category)],
);

export const portalOrders = sqliteTable(
    "portal_orders",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        userId: integer("user_id")
            .notNull()
            .references(() => users.id),
        customerKey: text("customer_key", { length: 36 }).notNull(),
        customerName: text("customer_name", { length: 255 }).notNull().default(""),
        status: text("status", { length: 16 }).notNull().default("new"),
        note: text("note", { length: 500 }).notNull().default(""),
        reason: text("reason", { length: 500 }).notNull().default(""),
        createdAt: text("created_at").notNull().default(now),
        updatedAt: text("updated_at").notNull().default(now),
        updatedBy: integer("updated_by").references(() => users.id),
    },
    (t) => [index("ix_portal_orders_user_id").on(t.userId), index("ix_portal_orders_status").on(t.status)],
);

export const portalPlans = sqliteTable(
    "portal_plans",
    {
        userId: integer("user_id")
            .notNull()
            .references(() => users.id),
        month: text("month", { length: 7 }).notNull(),
        amount: real("amount").notNull(),
        updatedBy: integer("updated_by").references(() => users.id),
        updatedAt: text("updated_at").notNull().default(now),
    },
    (t) => [primaryKey({ columns: [t.userId, t.month] })],
);

export const portalAudit = sqliteTable(
    "portal_audit",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        userId: integer("user_id").references(() => users.id),
        at: text("at").notNull().default(now),
        action: text("action", { length: 48 }).notNull(),
        detail: text("detail", { length: 500 }).notNull().default(""),
    },
    (t) => [index("ix_portal_audit_user_id").on(t.userId), index("ix_portal_audit_at").on(t.at)],
);

export const portalOrderLines = sqliteTable(
    "portal_order_lines",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        orderId: integer("order_id")
            .notNull()
            .references(() => portalOrders.id),
        productKey: text("product_key", { length: 36 }).notNull(),
        code: text("code", { length: 64 }).notNull().default(""),
        name: text("name", { length: 255 }).notNull().default(""),
        qty: real("qty").notNull(),
    },
    (t) => [index("ix_portal_order_lines_order_id").on(t.orderId)],
);
