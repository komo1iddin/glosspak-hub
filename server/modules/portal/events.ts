import "server-only";

import { translator } from "@/server/core/i18n";
import type { DigestContext, HubEvent } from "@/server/core/registry";
import { rows } from "@/server/core/sql";

export const FULFIL_PERMISSION = "portal.fulfil";
export const EVENT_KIND = "portal_order_new";

export const events = {
    kinds: [{ kind: EVENT_KIND, permission: FULFIL_PERMISSION }],
    list(ctx: DigestContext): HubEvent[] {
        if (!ctx.perms.has(FULFIL_PERMISSION)) return [];
        const t = translator(ctx.locale);
        return rows<{ id: number; manager: string; customer: string; lines: number }>(
            ctx.db,
            `SELECT o.id, u.username AS manager, o.customer_name AS customer, (SELECT COUNT(*) FROM portal_order_lines l WHERE l.order_id = o.id) AS lines
             FROM portal_orders o JOIN users u ON u.id = o.user_id WHERE o.status = 'new' ORDER BY o.id`,
        ).map((o) => ({ kind: EVENT_KIND, key: `portal_order:${o.id}`, text: t("modules.portal.event.portal_order_new", { id: o.id, manager: o.manager, customer: o.customer, lines: o.lines }) }));
    },
};
