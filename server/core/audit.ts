import "server-only";

import { nowLocal } from "./dates";
import type { Db } from "./db";
import { exec, rows } from "./sql";

export const AUDIT_LIMIT = 500;

export type HubAuditRow = { id: number; at: string; userId: number | null; login: string | null; action: string; detail: string };

export function logHub(db: Db, userId: number | null, action: string, detail = "", now = new Date()): void {
    try {
        exec(db, "INSERT INTO hub_audit (user_id, at, action, detail) VALUES (:u, :t, :a, :d)", { u: userId, t: nowLocal(now), a: action.slice(0, 48), d: detail.slice(0, 500) });
    } catch (exc) {
        console.error(`hub jurnali yozilmadi: ${exc instanceof Error ? exc.message : String(exc)}`);
    }
}

export function listHubAudit(db: Db, limit = AUDIT_LIMIT): HubAuditRow[] {
    return rows<HubAuditRow>(
        db,
        `SELECT a.id, a.at, a.user_id AS userId, u.username AS login, a.action, a.detail
           FROM hub_audit a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT :n`,
        { n: Math.min(Math.max(limit, 1), AUDIT_LIMIT) },
    );
}
