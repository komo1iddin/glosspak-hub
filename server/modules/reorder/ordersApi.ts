import "server-only";

import { z } from "zod";

import type { ApiContext } from "@/server/core/api";
import { hasPermission, type Session } from "@/server/core/auth";
import { transaction, type Db } from "@/server/core/db";
import { ForbiddenError } from "@/server/core/errors";
import { myRating } from "@/server/core/agents";
import { one, rows } from "@/server/core/sql";

import { loadProfile } from "./config";
import { loadCatalog, packOrder, type Packing } from "./packing";
import { APPROVE_PERMISSION, approve, editLine, getOrder, lastApproved, openOrder, orderExcel, OrderError, REVIEW_PERMISSION, review, sendBack, type Order } from "./orders";

export type OrderBrief = { runId: number; rating: "up" | "down" | null; summary: string; items: { code: string; ref: string; priority: "high" | "medium" | "low" }[] };
export type OrderSource = { stockDate: string; openShipments: number; profile: NonNullable<Order["profile"]>; packing: Packing; oldCountsInternal: boolean };
export type OrderView = Order & {
    brief: OrderBrief | null;
    source: OrderSource | null;
    can: { edit: boolean; review: boolean; approve: boolean; sendBack: boolean };
};

const APPROVED_SHOWN_DAYS = 10;

const canReview = (s: Session) => hasPermission(s, REVIEW_PERMISSION);
const canApprove = (s: Session) => hasPermission(s, APPROVE_PERMISSION);

function briefFor(db: Db, orderId: number, s: Session): OrderBrief | null {
    const run = rows<{ id: number; brief: string }>(db, "SELECT id, brief FROM agent_runs WHERE ref_kind = 'reorder_order' AND ref_id = :id AND brief IS NOT NULL ORDER BY id DESC LIMIT 1", { id: orderId })[0];
    if (!run) return null;
    const b = JSON.parse(run.brief) as { summary: Record<string, string>; items: OrderBrief["items"] };
    return { runId: run.id, rating: myRating(db, run.id, s.login), summary: b.summary[s.locale] ?? "", items: b.items };
}

export function view(db: Db, s: Session, order: Order): OrderView {
    return {
        ...order,
        brief: briefFor(db, order.id, s),
        source: order.profile
            ? {
                  stockDate: order.asOf,
                  openShipments: one<number>(db, "SELECT COUNT(*) FROM reorder_shipments WHERE closed_by IS NULL") ?? 0,
                  profile: order.profile,
                  packing: packOrder(order.lines.map((l) => ({ code: l.code, qty: l.finalQty })), loadCatalog(), loadProfile().truckKg),
                  oldCountsInternal: order.profile.internalPartners.length > 0,
              }
            : null,
        can: {
            edit: order.status === "draft" && canReview(s),
            review: order.status === "draft" && canReview(s),
            approve: order.status === "reviewed" && canApprove(s) && order.reviewedBy !== s.login,
            sendBack: order.status === "reviewed" && canApprove(s),
        },
    };
}

export function currentOrder(db: Db, s: Session, now = new Date()): OrderView | null {
    if (!canReview(s) && !canApprove(s)) return null;
    const open = openOrder(db);
    if (open) return view(db, s, open);
    const last = lastApproved(db);
    if (last?.approvedAt && now.getTime() - Date.parse(last.approvedAt.replace(" ", "T")) <= APPROVED_SHOWN_DAYS * 86_400_000) return view(db, s, last);
    return null;
}

export const actionSchema = z.discriminatedUnion("action", [
    z.object({ action: z.literal("save"), lines: z.array(z.object({ id: z.number().int(), qty: z.number().min(0).max(1e9), reason: z.string().max(300) })).max(1000) }),
    z.object({ action: z.literal("review"), lines: z.array(z.object({ id: z.number().int(), qty: z.number().min(0).max(1e9), reason: z.string().max(300) })).max(1000).optional() }),
    z.object({ action: z.literal("approve") }),
    z.object({ action: z.literal("return"), comment: z.string().min(1).max(500) }),
]);

export async function orderAction(c: ApiContext, id: number, raw: unknown): Promise<Response> {
    const parsed = actionSchema.safeParse(raw);
    if (!parsed.success) return Response.json({ code: "bad_request" }, { status: 400 });
    const a = parsed.data;
    const user = c.session.login;
    if ((a.action === "save" || a.action === "review") && !canReview(c.session)) throw new ForbiddenError("Ko'rib chiqishga ruxsat yo'q");
    if ((a.action === "approve" || a.action === "return") && !canApprove(c.session)) throw new ForbiddenError("Tasdiqlashga ruxsat yo'q");
    if (a.action === "save" || a.action === "review") {
        transaction(c.db, () => {
            for (const l of a.lines ?? []) editLine(c.db, { orderId: id, lineId: l.id, qty: l.qty, reason: l.reason, user });
            if (a.action === "review") review(c.db, { orderId: id, user });
        });
    }
    if (a.action === "return") sendBack(c.db, { orderId: id, user, comment: a.comment });
    if (a.action === "approve") await approve(c.db, { orderId: id, user, reportsDir: c.settings.reportsDir, locale: c.session.locale });
    const order = getOrder(c.db, id);
    if (!order) throw new OrderError("Buyurtma topilmadi", "order_not_found");
    return Response.json(view(c.db, c.session, order));
}

export async function orderFile(c: ApiContext, id: number): Promise<Response> {
    if (!canReview(c.session) && !canApprove(c.session)) throw new ForbiddenError("Ruxsat yo'q");
    const order = getOrder(c.db, id);
    if (!order) return Response.json({ code: "order_not_found" }, { status: 404 });
    const body = await orderExcel(order, c.session.locale);
    return new Response(new Uint8Array(body), {
        headers: {
            "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "content-disposition": `attachment; filename="koala_buyurtma_${order.asOf}_${order.id}.xlsx"`,
        },
    });
}
