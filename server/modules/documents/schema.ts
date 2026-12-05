import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const documentHeaders = sqliteTable(
    "documents_headers",
    {
        key: text("key", { length: 36 }).primaryKey(),
        kind: text("kind", { length: 24 }).notNull(),
        entity: text("entity", { length: 64 }).notNull(),
        number: text("number", { length: 32 }).notNull().default(""),
        date: text("date").notNull(),
        month: text("month").notNull(),
        orgKey: text("org_key", { length: 36 }).notNull().default(""),
        partnerKey: text("partner_key", { length: 36 }).notNull().default(""),
        employeeKey: text("employee_key", { length: 36 }).notNull().default(""),
        amount: real("amount").notNull().default(0),
        currencyKey: text("currency_key", { length: 36 }).notNull().default(""),
        rate: real("rate").notNull().default(1),
        amountAcc: real("amount_acc").notNull().default(0),
        posted: integer("posted").notNull(),
        deleted: integer("deleted").notNull(),
        version: text("version", { length: 32 }).notNull(),
        syncedAt: text("synced_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
    },
    (t) => [index("ix_documents_headers_kind_month").on(t.kind, t.month), index("ix_documents_headers_partner").on(t.partnerKey, t.date)],
);

export const documentLines = sqliteTable(
    "documents_lines",
    {
        docKey: text("doc_key", { length: 36 }).notNull(),
        lineNo: integer("line_no").notNull(),
        productKey: text("product_key", { length: 36 }).notNull().default(""),
        qty: real("qty").notNull().default(0),
        amount: real("amount").notNull().default(0),
    },
    (t) => [primaryKey({ columns: [t.docKey, t.lineNo] }), index("ix_documents_lines_product").on(t.productKey)],
);
