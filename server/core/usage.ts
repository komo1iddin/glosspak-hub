import "server-only";

import { nowLocal } from "./dates";
import type { Db } from "./db/connection";
import { exec, rows } from "./sql";

export type UsageKind = "brief_read" | "page_view";

export function recordUsage(db: Db, userId: number, kind: UsageKind, target: string, now = new Date()): void {
    const at = nowLocal(now);
    exec(
        db,
        `INSERT INTO usage_events (user_id, day, kind, target, count, last_at) VALUES (:u, :d, :k, :t, 1, :a)
         ON CONFLICT (user_id, day, kind, target) DO UPDATE SET count = count + 1, last_at = excluded.last_at`,
        { u: userId, d: at.slice(0, 10), k: kind, t: target.slice(0, 128), a: at },
    );
}

export type UsageRow = { login: string; day: string; kind: UsageKind; target: string; count: number };

export function usageSince(db: Db, from: string, filter: { kind?: UsageKind; target?: string } = {}): UsageRow[] {
    return rows<UsageRow>(
        db,
        `SELECT u.username AS login, e.day, e.kind, e.target, e.count FROM usage_events e JOIN users u ON u.id = e.user_id
         WHERE e.day >= :f AND (:k IS NULL OR e.kind = :k) AND (:t IS NULL OR e.target LIKE :t || '%')
         ORDER BY e.day DESC, u.username, e.kind, e.target`,
        { f: from, k: filter.kind ?? null, t: filter.target ?? null },
    );
}
