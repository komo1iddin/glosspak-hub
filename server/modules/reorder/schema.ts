import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import { products } from "../base/schema";
import type { ReorderNote } from "./engine";

const now = sql`(CURRENT_TIMESTAMP)`;

export const inTransitImports = sqliteTable("in_transit_imports", {
    id: integer("id").primaryKey({ autoIncrement: true }),
    importedAt: text("imported_at").notNull().default(now),
    filename: text("filename", { length: 255 }).notNull().default(""),
    username: text("username", { length: 64 }).notNull().default(""),
    rows: integer("rows").notNull().default(0),
    products: integer("products").notNull().default(0),
    totalQty: real("total_qty").notNull().default(0),
});

export const inTransit = sqliteTable(
    "in_transit",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        productKey: text("product_key", { length: 36 })
            .notNull()
            .references(() => products.key),
        qty: real("qty").notNull(),
        orderedOn: text("ordered_on"),
        eta: text("eta"),
        note: text("note", { length: 255 }).notNull().default(""),
        source: text("source", { length: 16 }).notNull().default("csv"),
        stage: text("stage", { length: 32 }).notNull().default(""),
        importId: integer("import_id").references(() => inTransitImports.id),
    },
    (t) => [index("ix_in_transit_product_key").on(t.productKey), index("ix_in_transit_source").on(t.source)],
);

export const reorderRuns = sqliteTable("reorder_runs", {
    id: integer("id").primaryKey({ autoIncrement: true }),
    createdAt: text("created_at").notNull().default(now),
    asOf: text("as_of").notNull(),
    months: text("months", { mode: "json" }).$type<string[]>().notNull(),
    rules: text("rules", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    reportPath: text("report_path", { length: 512 }).notNull().default(""),
});

export const reorderLines = sqliteTable(
    "reorder_lines",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        runId: integer("run_id")
            .notNull()
            .references(() => reorderRuns.id),
        productKey: text("product_key", { length: 36 })
            .notNull()
            .references(() => products.key),
        code: text("code", { length: 64 }).notNull(),
        name: text("name", { length: 255 }).notNull(),
        monthly: text("monthly", { mode: "json" }).$type<number[]>().notNull(),
        maxMonth: real("max_month").notNull(),
        targetQty: real("target_qty").notNull(),
        stock: real("stock").notNull(),
        inTransit: real("in_transit").notNull(),
        netNeed: real("net_need").notNull(),
        orderQty: real("order_qty").notNull(),
        dailyRate: real("daily_rate").notNull(),
        coverDays: real("cover_days"),
        stockoutDate: text("stockout_date"),
        orderDeadline: text("order_deadline"),
        status: text("status", { length: 32 }).notNull(),
        comment: text("comment", { mode: "json" }).$type<ReorderNote[]>().notNull().default(sql`'[]'`),
    },
    (t) => [index("ix_reorder_lines_run_id").on(t.runId), index("ix_reorder_lines_status").on(t.status)],
);

export const reorderProducts = sqliteTable("reorder_products", {
    productKey: text("product_key", { length: 36 })
        .primaryKey()
        .references(() => products.key),
    packSize: integer("pack_size"),
});

export const reorderOrders = sqliteTable(
    "reorder_orders",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        createdAt: text("created_at").notNull().default(now),
        runId: integer("run_id").notNull(),
        asOf: text("as_of").notNull(),
        agentRunId: integer("agent_run_id"),
        status: text("status", { length: 16 }).notNull().default("draft"),
        reviewedBy: text("reviewed_by", { length: 64 }),
        reviewedAt: text("reviewed_at"),
        approvedBy: text("approved_by", { length: 64 }),
        approvedAt: text("approved_at"),
        comment: text("comment").notNull().default(""),
        excelPath: text("excel_path", { length: 512 }).notNull().default(""),
        rule: text("rule", { length: 8 }).notNull().default("old"),
        profile: text("profile", { mode: "json" }).$type<{ leadDays: number; reviewDays: number; safetyDays: { A: number; B: number; C: number }; internalPartners: string[] }>(),
    },
    (t) => [index("ix_reorder_orders_status").on(t.status)],
);

export const reorderOrderLines = sqliteTable(
    "reorder_order_lines",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        orderId: integer("order_id")
            .notNull()
            .references(() => reorderOrders.id),
        productKey: text("product_key", { length: 36 }).notNull(),
        code: text("code", { length: 64 }).notNull(),
        name: text("name", { length: 255 }).notNull(),
        status: text("status", { length: 32 }).notNull(),
        calcQty: real("calc_qty").notNull(),
        finalQty: real("final_qty").notNull(),
        unitCost: real("unit_cost"),
        stockoutDate: text("stockout_date"),
        orderDeadline: text("order_deadline"),
        editedBy: text("edited_by", { length: 64 }),
        editReason: text("edit_reason").notNull().default(""),
        altQty: real("alt_qty"),
        dailyRate: real("daily_rate"),
        abc: text("abc", { length: 1 }),
    },
    (t) => [index("ix_reorder_order_lines_order_id").on(t.orderId)],
);

export const reorderShipments = sqliteTable(
    "reorder_shipments",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        createdAt: text("created_at").notNull().default(now),
        createdBy: text("created_by", { length: 64 }).notNull().default(""),
        source: text("source", { length: 16 }).notNull(),
        orderId: integer("order_id"),
        stage: text("stage", { length: 16 }).notNull().default("ordered"),
        orderedOn: text("ordered_on").notNull(),
        eta: text("eta"),
        closedBy: text("closed_by", { length: 8 }),
        closedOn: text("closed_on"),
        note: text("note", { length: 255 }).notNull().default(""),
        excelMissingAt: text("excel_missing_at"),
        updatedAt: text("updated_at").notNull().default(now),
        updatedBy: text("updated_by", { length: 64 }).notNull().default(""),
    },
    (t) => [uniqueIndex("ix_reorder_shipments_order_id").on(t.orderId), index("ix_reorder_shipments_stage").on(t.stage)],
);

export const reorderShipmentLines = sqliteTable(
    "reorder_shipment_lines",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        shipmentId: integer("shipment_id")
            .notNull()
            .references(() => reorderShipments.id),
        productKey: text("product_key", { length: 36 })
            .notNull()
            .references(() => products.key),
        qty: real("qty").notNull(),
        receivedQty: real("received_qty").notNull().default(0),
    },
    (t) => [index("ix_reorder_shipment_lines_shipment").on(t.shipmentId), index("ix_reorder_shipment_lines_product").on(t.productKey)],
);

export const reorderShipmentStages = sqliteTable(
    "reorder_shipment_stages",
    {
        shipmentId: integer("shipment_id")
            .notNull()
            .references(() => reorderShipments.id),
        stage: text("stage", { length: 16 }).notNull(),
        planDate: text("plan_date"),
        factDate: text("fact_date"),
    },
    (t) => [primaryKey({ columns: [t.shipmentId, t.stage] })],
);
