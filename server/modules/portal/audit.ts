import "server-only";

import { nowLocal } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { exec, one, rows } from "@/server/core/sql";

export const VIEW_EVERY_MIN = 30;
export const AUDIT_LIMIT = 500;

export type AuditRow = { id: number; at: string; userId: number | null; login: string | null; action: string; detail: string };

export function logAudit(db: Db, userId: number | null, action: string, detail = "", now = new Date()): void {
    try {
        if (action.startsWith("view:") && userId !== null) {
            const since = nowLocal(new Date(now.getTime() - VIEW_EVERY_MIN * 60_000));
            const seen = one<number>(db, "SELECT COUNT(*) FROM portal_audit WHERE user_id = :u AND action = :a AND at >= :s", { u: userId, a: action, s: since });
            if (Number(seen) > 0) return;
        }
        exec(db, "INSERT INTO portal_audit (user_id, at, action, detail) VALUES (:u, :t, :a, :d)", { u: userId, t: nowLocal(now), a: action.slice(0, 48), d: detail.slice(0, 500) });
    } catch (exc) {
        console.error(`portal jurnali yozilmadi: ${exc instanceof Error ? exc.message : String(exc)}`);
    }
}

export function listAudit(db: Db, limit = AUDIT_LIMIT): AuditRow[] {
    return rows<AuditRow>(
        db,
        `SELECT a.id, a.at, a.user_id AS userId, u.username AS login, a.action, a.detail
         FROM portal_audit a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT :n`,
        { n: Math.min(Math.max(limit, 1), AUDIT_LIMIT) },
    );
}
