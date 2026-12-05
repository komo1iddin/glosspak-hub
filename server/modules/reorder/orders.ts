import "server-only";

import ExcelJS from "exceljs";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Locale } from "@/server/core/auth";
import { transaction, type Db } from "@/server/core/db";
import { nowLocal } from "@/server/core/dates";
import { HubError } from "@/server/core/errors";
import { translator } from "@/server/core/i18n";
import { exec, one, rows } from "@/server/core/sql";

import type { Status } from "./engine";
import { syncApprovedTransit } from "./orderTransit";
import type { OrderLine } from "./queries";
import { NS, statusLabel } from "./texts";

export const REVIEW_PERMISSION = "reorder.review";
export const APPROVE_PERMISSION = "reorder.approve";

export type OrderStatus = "draft" | "reviewed" | "approved" | "superseded";
export type OrderRow = {
    id: number; createdAt: string; runId: number; asOf: string; agentRunId: number | null; status: OrderStatus;
    reviewedBy: string | null; reviewedAt: string | null; approvedBy: string | null; approvedAt: string | null; comment: string; excelPath: string;
    rule: "old" | "new"; profile: OrderProfile | null;
};
export type OrderLineRow = {
    id: number; code: string; name: string; status: Status; calcQty: number; finalQty: number; unitCost: number | null;
    stockoutDate: string | null; orderDeadline: string | null; editedBy: string | null; editReason: string;
    altQty: number | null; dailyRate: number | null; abc: string | null;
};
export type Order = OrderRow & { lines: OrderLineRow[]; totalQty: number; totalAmount: number };

export class OrderError extends HubError {
    constructor(message: string, code: "order_not_found" | "order_state" | "order_same_person" | "order_line" | "order_reason") {
        super(message, code);
        this.name = "OrderError";
    }
}

const ORDER_COLS = `id, created_at AS createdAt, run_id AS runId, as_of AS asOf, agent_run_id AS agentRunId, status, reviewed_by AS reviewedBy,
    reviewed_at AS reviewedAt, approved_by AS approvedBy, approved_at AS approvedAt, comment, excel_path AS excelPath, rule, profile`;

export function heldOpenOrder(db: Db): number | null {
    return one<number>(
        db,
        `SELECT MAX(o.id) FROM reorder_orders o
          WHERE o.status = 'reviewed'
             OR (o.status = 'draft' AND (o.comment <> '' OR EXISTS (SELECT 1 FROM reorder_order_lines l WHERE l.order_id = o.id AND l.edited_by IS NOT NULL)))`,
    );
}

export type OrderProfile = { leadDays: number; reviewDays: number; safetyDays: { A: number; B: number; C: number }; internalPartners: string[] };

export type DraftExtra = { rule: "old" | "new"; profile: OrderProfile; alt: ReadonlyMap<string, { qty: number; rate: number; abc: string }> };

export function createDraft(db: Db, o: { runId: number; asOf: string; agentRunId: number | null; lines: readonly OrderLine[]; extra?: DraftExtra }): number {
    return transaction(db, () => {
        const held = heldOpenOrder(db);
        if (held) throw new OrderError(`Order #${held} is being worked on: no new draft`, "order_state");
        exec(db, "UPDATE reorder_orders SET status = 'superseded' WHERE status = 'draft'");
        const id = Number(
            exec(db, "INSERT INTO reorder_orders (run_id, as_of, agent_run_id, rule, profile) VALUES (:r, :a, :g, :rule, :profile)", {
                r: o.runId, a: o.asOf, g: o.agentRunId, rule: o.extra?.rule ?? "old", profile: o.extra ? JSON.stringify(o.extra.profile) : null,
            }).lastInsertRowid,
        );
        for (const l of o.lines) {
            const key = one<string>(db, "SELECT key FROM products WHERE code = :c", { c: l.code }) ?? l.code;
            const alt = o.extra?.alt.get(l.code);
            exec(
                db,
                `INSERT INTO reorder_order_lines (order_id, product_key, code, name, status, calc_qty, final_qty, unit_cost, stockout_date, order_deadline, alt_qty, daily_rate, abc)
                 VALUES (:o, :k, :c, :n, :s, :q, :q, :u, :so, :d, :aq, :ar, :ab)`,
                {
                    o: id, k: key, c: l.code, n: l.name, s: l.status, q: l.orderQty, u: l.orderAmount !== null && l.orderQty > 0 ? l.orderAmount / l.orderQty : null,
                    so: l.stockoutDate, d: l.orderDeadline, aq: alt?.qty ?? null, ar: alt?.rate ?? null, ab: alt?.abc ?? null,
                },
            );
        }
        return id;
    });
}

export function getOrder(db: Db, id: number): Order | null {
    const raw = rows<Omit<OrderRow, "profile"> & { profile: string | null }>(db, `SELECT ${ORDER_COLS} FROM reorder_orders WHERE id = :id`, { id })[0];
    if (!raw) return null;
    const o: OrderRow = { ...raw, profile: raw.profile ? (JSON.parse(raw.profile) as OrderProfile) : null };
    const lines = rows<OrderLineRow>(
        db,
        `SELECT id, code, name, status, calc_qty AS calcQty, final_qty AS finalQty, unit_cost AS unitCost, stockout_date AS stockoutDate,
                order_deadline AS orderDeadline, edited_by AS editedBy, edit_reason AS editReason, alt_qty AS altQty, daily_rate AS dailyRate, abc
           FROM reorder_order_lines WHERE order_id = :id ORDER BY id`,
        { id },
    );
    const totalQty = lines.reduce((a, l) => a + l.finalQty, 0);
    const totalAmount = lines.reduce((a, l) => a + (l.unitCost ?? 0) * l.finalQty, 0);
    return { ...o, lines, totalQty, totalAmount };
}

export function openOrder(db: Db): Order | null {
    const id = one<number>(db, "SELECT MAX(id) FROM reorder_orders WHERE status IN ('draft', 'reviewed')");
    return id ? getOrder(db, id) : null;
}

export function lastApproved(db: Db): Order | null {
    const id = one<number>(db, "SELECT MAX(id) FROM reorder_orders WHERE status = 'approved'");
    return id ? getOrder(db, id) : null;
}

function must(db: Db, id: number, status: OrderStatus): Order {
    const o = getOrder(db, id);
    if (!o) throw new OrderError("Buyurtma topilmadi", "order_not_found");
    if (o.status !== status) throw new OrderError(`Buyurtma holati ${o.status}, kerak: ${status}`, "order_state");
    return o;
}

export function editLine(db: Db, o: { orderId: number; lineId: number; qty: number; reason: string; user: string }): void {
    const order = must(db, o.orderId, "draft");
    const line = order.lines.find((l) => l.id === o.lineId);
    if (!line || !(o.qty >= 0) || !Number.isFinite(o.qty)) throw new OrderError("Qator yoki miqdor noto'g'ri", "order_line");
    if (o.qty !== line.calcQty && !o.reason.trim()) throw new OrderError("Miqdor o'zgarsa sababi yoziladi", "order_reason");
    exec(db, "UPDATE reorder_order_lines SET final_qty = :q, edited_by = :u, edit_reason = :r WHERE id = :id", {
        q: o.qty, u: o.qty === line.calcQty ? null : o.user, r: o.qty === line.calcQty ? "" : o.reason.trim(), id: o.lineId,
    });
}

export function review(db: Db, o: { orderId: number; user: string }): void {
    must(db, o.orderId, "draft");
    exec(db, "UPDATE reorder_orders SET status = 'reviewed', reviewed_by = :u, reviewed_at = :n, comment = '' WHERE id = :id", { u: o.user, n: nowLocal(), id: o.orderId });
}

export function sendBack(db: Db, o: { orderId: number; user: string; comment: string }): void {
    must(db, o.orderId, "reviewed");
    if (!o.comment.trim()) throw new OrderError("Qaytarish sababi yoziladi", "order_reason");
    exec(db, "UPDATE reorder_orders SET status = 'draft', comment = :c, reviewed_by = NULL, reviewed_at = NULL WHERE id = :id", { c: `${o.user}: ${o.comment.trim()}`, id: o.orderId });
}

export async function approve(db: Db, o: { orderId: number; user: string; reportsDir: string | null; locale: Locale }): Promise<Order> {
    const order = must(db, o.orderId, "reviewed");
    if (order.reviewedBy === o.user) throw new OrderError("Ko'rib chiqqan odam tasdiqlay olmaydi", "order_same_person");
    const at = nowLocal();
    let path = "";
    if (o.reportsDir) {
        mkdirSync(o.reportsDir, { recursive: true });
        path = join(o.reportsDir, `koala_buyurtma_${order.asOf}_${order.id}.xlsx`);
        writeFileSync(path, await orderExcel({ ...order, approvedBy: o.user, approvedAt: at }, o.locale));
    }
    transaction(db, () => {
        exec(db, "UPDATE reorder_orders SET status = 'approved', approved_by = :u, approved_at = :n, excel_path = :p WHERE id = :id", { u: o.user, n: at, p: path, id: o.orderId });
        syncApprovedTransit(db);
    });
    return getOrder(db, o.orderId)!;
}

export async function orderExcel(order: Order, locale: Locale): Promise<Buffer> {
    const t = translator(locale);
    const c = (k: string) => t(`${NS}.order.col.${k}`);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(t(`${NS}.order.sheet`));
    ws.addRow([t(`${NS}.order.title`, { id: order.id, date: order.asOf })]).font = { bold: true, size: 13 };
    ws.addRow([`${t(`${NS}.order.reviewed`)}: ${order.reviewedBy ?? "—"} ${order.reviewedAt ?? ""}`]);
    ws.addRow([`${t(`${NS}.order.approved`)}: ${order.approvedBy ?? "—"} ${order.approvedAt ?? ""}`]);
    ws.addRow([]);
    const head = ws.addRow([c("code"), c("name"), c("status"), c("calcQty"), c("finalQty"), c("diff"), c("unitCost"), c("amount"), c("reason")]);
    head.font = { bold: true };
    for (const l of order.lines) {
        ws.addRow([l.code, l.name, statusLabel(t, l.status), l.calcQty, l.finalQty, l.finalQty - l.calcQty, l.unitCost === null ? null : Math.round(l.unitCost), l.unitCost === null ? null : Math.round(l.unitCost * l.finalQty), l.editReason]);
    }
    ws.addRow([t(`${NS}.order.total`), "", "", order.lines.reduce((a, l) => a + l.calcQty, 0), order.totalQty, order.totalQty - order.lines.reduce((a, l) => a + l.calcQty, 0), "", Math.round(order.totalAmount), ""]).font = { bold: true };
    for (const [i, w] of [12, 40, 16, 12, 12, 10, 14, 16, 30].entries()) ws.getColumn(i + 1).width = w;
    for (const col of [4, 5, 6, 7, 8]) ws.getColumn(col).numFmt = "#,##0";
    return Buffer.from(await wb.xlsx.writeBuffer());
}
