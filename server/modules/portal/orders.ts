import "server-only";

import { lastMonths, nowLocal, today } from "@/server/core/dates";
import { transaction, type Db } from "@/server/core/db";
import { ForbiddenError, HubError } from "@/server/core/errors";
import { exec, one, rows } from "@/server/core/sql";

import { logAudit } from "./audit";
import { portalStock } from "./stock";
import { SALES_SOURCE } from "./salesSource";

export const ORDER_STATUSES = ["new", "accepted", "entered", "rejected", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const MAX_LINES = 50;
export const MAX_QTY = 1_000_000;
export const NOTE_MAX = 500;
export const CUSTOMER_MONTHS = 24;

export type OrderOptions = { customers: { key: string; name: string }[]; products: { key: string; code: string; name: string; qty: number }[] };
export type OrderInput = { customerKey?: string | null; newCustomer?: string | null; note?: string | null; lines: { productKey: string; qty: number }[] };
export const NEW_CUSTOMER_MAX = 120;
export type Viewer = { id: number; fulfil: boolean };

export type OrderRow = { id: number; manager: string; customer: string; newCustomer: boolean; status: OrderStatus; note: string; reason: string; lines: number; qty: number; createdAt: string; updatedAt: string };
export type OrderDetail = OrderRow & { items: { code: string; name: string; qty: number }[]; updatedBy: string | null };

export function orderOptions(db: Db, scope: readonly string[]): OrderOptions {
    if (!scope.length) return { customers: [], products: [] };
    const from = lastMonths(today(), CUSTOMER_MONTHS, true)[0][0];
    const customers = rows<{ key: string; name: string }>(
        db,
        `SELECT DISTINCT c.key AS key, c.name AS name FROM ${SALES_SOURCE} f
         JOIN products p ON p.key = f.product_key JOIN customers c ON c.key = f.customer_key
         WHERE p.category IN :cats AND f.month >= :from ORDER BY c.name`,
        { cats: [...scope], from },
    );
    const qty = new Map(portalStock(db, scope).rows.map((r) => [r.code, r.qty]));
    const products = rows<{ key: string; code: string; name: string }>(db, "SELECT key, code, name FROM products WHERE category IN :cats ORDER BY name", { cats: [...scope] }).map((p) => ({ ...p, qty: qty.get(p.code) ?? 0 }));
    return { customers, products };
}

export function createOrder(db: Db, userId: number, scope: readonly string[], input: OrderInput): number {
    const note = (input.note ?? "").trim();
    if (note.length > NOTE_MAX) throw new HubError("izoh juda uzun", "bad_order");
    const merged = new Map<string, number>();
    for (const l of input.lines) {
        if (!Number.isFinite(l.qty) || l.qty <= 0 || l.qty > MAX_QTY) throw new HubError("miqdor noto'g'ri", "bad_order");
        merged.set(l.productKey, (merged.get(l.productKey) ?? 0) + l.qty);
    }
    if (!merged.size || merged.size > MAX_LINES) throw new HubError("qatorlar soni noto'g'ri", "bad_order");

    const typed = (input.newCustomer ?? "").replace(/\s+/g, " ").trim();
    let customer: { key: string; name: string } | undefined;
    if (typed) {
        if (typed.length < 2 || typed.length > NEW_CUSTOMER_MAX) throw new HubError("mijoz nomi noto'g'ri", "bad_order");
        const same = rows<{ key: string; name: string }>(db, "SELECT key, name FROM customers WHERE name = :n COLLATE NOCASE LIMIT 1", { n: typed })[0];
        customer = same ?? { key: "", name: typed };
    } else {
        customer = orderOptions(db, scope).customers.find((c) => c.key === input.customerKey);
        if (!customer) throw new HubError("mijoz doiradan tashqarida", "out_of_scope");
    }
    const found = new Map(rows<{ key: string; code: string; name: string }>(db, "SELECT key, code, name FROM products WHERE key IN :keys AND category IN :cats", { keys: [...merged.keys()], cats: [...scope] }).map((p) => [p.key, p]));
    if ([...merged.keys()].some((k) => !found.has(k))) throw new HubError("tovar doiradan tashqarida", "out_of_scope");

    const created = transaction(db, () => {
        const at = nowLocal();
        const id = Number(
            exec(db, "INSERT INTO portal_orders (user_id, customer_key, customer_name, status, note, created_at, updated_at) VALUES (:u, :c, :n, 'new', :note, :t, :t)", { u: userId, c: customer.key, n: customer.name, note, t: at }).lastInsertRowid,
        );
        for (const [key, qty] of merged) {
            const p = found.get(key)!;
            exec(db, "INSERT INTO portal_order_lines (order_id, product_key, code, name, qty) VALUES (:o, :k, :c, :n, :q)", { o: id, k: key, c: p.code, n: p.name, q: qty });
        }
        return id;
    });
    logAudit(db, userId, "order_create", `№${created}${customer.key === "" ? " (yangi mijoz)" : ""}`);
    return created;
}

const LIST_SQL = `SELECT o.id, u.username AS manager, o.customer_name AS customer, (o.customer_key = '') AS newCustomer, o.status, o.note, o.reason, o.created_at AS createdAt, o.updated_at AS updatedAt,
    (SELECT COUNT(*) FROM portal_order_lines l WHERE l.order_id = o.id) AS lines,
    (SELECT COALESCE(SUM(l.qty), 0) FROM portal_order_lines l WHERE l.order_id = o.id) AS qty
    FROM portal_orders o JOIN users u ON u.id = o.user_id`;

export function listOrders(db: Db, v: Viewer): OrderRow[] {
    return rows<OrderRow>(db, `${LIST_SQL} ${v.fulfil ? "" : "WHERE o.user_id = :u"} ORDER BY o.id DESC`, { u: v.id }).map((r) => ({ ...r, newCustomer: Boolean(r.newCustomer) }));
}

export function getOrder(db: Db, v: Viewer, id: number): OrderDetail | null {
    const row = rows<OrderRow & { by: string | null }>(db, `${LIST_SQL.replace("o.updated_at AS updatedAt,", "o.updated_at AS updatedAt, (SELECT username FROM users WHERE id = o.updated_by) AS by,")} WHERE o.id = :id${v.fulfil ? "" : " AND o.user_id = :u"}`, { id, u: v.id })[0];
    if (!row) return null;
    const { by, ...rest } = row;
    return { ...rest, newCustomer: Boolean(rest.newCustomer), updatedBy: by, items: rows<{ code: string; name: string; qty: number }>(db, "SELECT code, name, qty FROM portal_order_lines WHERE order_id = :id ORDER BY id", { id }) };
}

export type OrderAction = "accept" | "enter" | "reject" | "cancel";
const FROM: Record<OrderAction, OrderStatus[]> = { accept: ["new"], enter: ["new", "accepted"], reject: ["new", "accepted"], cancel: ["new"] };
const TO: Record<OrderAction, OrderStatus> = { accept: "accepted", enter: "entered", reject: "rejected", cancel: "cancelled" };

export function applyAction(db: Db, v: Viewer, id: number, action: OrderAction, reason?: string | null): OrderStatus {
    const row = rows<{ user_id: number; status: OrderStatus }>(db, "SELECT user_id, status FROM portal_orders WHERE id = :id", { id })[0];
    if (!row || (!v.fulfil && row.user_id !== v.id)) throw new HubError("buyurtma topilmadi", "not_found");
    if (action === "cancel" ? row.user_id !== v.id : !v.fulfil) throw new ForbiddenError("bu amal sizga ruxsat etilmagan");
    if (!FROM[action].includes(row.status)) throw new HubError("holat bu amalga mos emas", "bad_status");
    const why = (reason ?? "").trim();
    if (action === "reject" && !why) throw new HubError("rad sababi kerak", "reason_required");
    if (why.length > NOTE_MAX) throw new HubError("sabab juda uzun", "bad_order");
    exec(db, "UPDATE portal_orders SET status = :s, reason = :r, updated_at = :t, updated_by = :u WHERE id = :id", { s: TO[action], r: action === "reject" ? why : "", t: nowLocal(), u: v.id, id });
    logAudit(db, v.id, `order_${action}`, `№${id}`);
    return TO[action];
}

export function newOrderCount(db: Db): number {
    return Number(one(db, "SELECT COUNT(*) FROM portal_orders WHERE status = 'new'") ?? 0);
}
