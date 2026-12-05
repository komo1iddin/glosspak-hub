import "server-only";

import { logHub } from "@/server/core/audit";
import { findUser } from "@/server/core/auth";
import { HubError } from "@/server/core/errors";
import { translator } from "@/server/core/i18n";
import type { DigestContext, HubEvent, TelegramActionContext, TelegramActionResult } from "@/server/core/registry";
import { rows } from "@/server/core/sql";

import { APPROVE_PERMISSION, approve, REVIEW_PERMISSION, review, sendBack } from "./orders";
import { NS } from "./texts";

export const REVIEW_KIND = "reorder_order_review";
export const APPROVE_KIND = "reorder_order_approve";
export const ACTION_PREFIX = "ro:";

type Open = { id: number; status: "draft" | "reviewed"; reviewedBy: string | null; products: number; amount: number };

const money = (n: number) => new Intl.NumberFormat("ru-RU").format(Math.round(n));

export const events = {
    kinds: [
        { kind: REVIEW_KIND, permission: REVIEW_PERMISSION },
        { kind: APPROVE_KIND, permission: APPROVE_PERMISSION },
    ],
    list(ctx: DigestContext): HubEvent[] {
        const t = translator(ctx.locale);
        const open = rows<Open>(
            ctx.db,
            `SELECT o.id, o.status, o.reviewed_by AS reviewedBy,
                    (SELECT COUNT(*) FROM reorder_order_lines l WHERE l.order_id = o.id AND l.final_qty > 0) AS products,
                    (SELECT COALESCE(SUM(l.final_qty * COALESCE(l.unit_cost, 0)), 0) FROM reorder_order_lines l WHERE l.order_id = o.id) AS amount
             FROM reorder_orders o WHERE o.status IN ('draft', 'reviewed') ORDER BY o.id DESC LIMIT 1`,
        );
        const out: HubEvent[] = [];
        for (const o of open) {
            const v = { id: o.id, products: o.products, amount: money(o.amount), who: o.reviewedBy ?? "" };
            if (o.status === "draft" && ctx.perms.has(REVIEW_PERMISSION)) {
                out.push({ kind: REVIEW_KIND, key: `reorder_order:${o.id}:draft`, text: t(`${NS}.tg.draft`, v), actions: [{ text: t(`${NS}.tg.reviewButton`), data: `${ACTION_PREFIX}r:${o.id}` }] });
            }
            if (o.status === "reviewed" && ctx.perms.has(APPROVE_PERMISSION)) {
                out.push({
                    kind: APPROVE_KIND,
                    key: `reorder_order:${o.id}:reviewed`,
                    text: t(`${NS}.tg.reviewed`, v),
                    actions: [
                        { text: t(`${NS}.tg.approveButton`), data: `${ACTION_PREFIX}a:${o.id}` },
                        { text: t(`${NS}.tg.backButton`), data: `${ACTION_PREFIX}b:${o.id}` },
                    ],
                });
            }
        }
        return out;
    },
};

export async function handleAction(ctx: TelegramActionContext): Promise<TelegramActionResult> {
    const t = translator(ctx.session.locale);
    const m = /^ro:([rab]):(\d+)$/.exec(ctx.data);
    if (!m) return { ok: false, text: t(`${NS}.tg.error.generic`) };
    const [, op, idText] = m;
    const orderId = Number(idText);
    const need = op === "r" ? REVIEW_PERMISSION : APPROVE_PERMISSION;
    if (!ctx.session.grants.includes(need)) return { ok: false, text: t(`${NS}.tg.error.forbidden`) };
    if (op === "b" && !ctx.reason?.trim()) return { ok: false, askReason: true, text: t(`${NS}.tg.reasonAsk`, { id: orderId }) };
    const user = ctx.session.login;
    try {
        if (op === "r") review(ctx.db, { orderId, user });
        else if (op === "a") await approve(ctx.db, { orderId, user, reportsDir: ctx.reportsDir, locale: ctx.session.locale });
        else sendBack(ctx.db, { orderId, user, comment: ctx.reason ?? "" });
    } catch (exc) {
        const code = exc instanceof HubError ? exc.code : "generic";
        const known = ["order_not_found", "order_state", "order_same_person", "order_reason"].includes(code);
        return { ok: false, text: t(`${NS}.tg.error.${known ? code : "generic"}`) };
    }
    const action = op === "r" ? "review" : op === "a" ? "approve" : "return";
    logHub(ctx.db, findUser(ctx.db, user)?.id ?? null, `koala_${action}`, `#${orderId} (Telegram)`);
    return { ok: true, text: t(`${NS}.tg.done.${action}`, { id: orderId }) };
}

export const telegramActions = { prefix: ACTION_PREFIX, handle: handleAction };
