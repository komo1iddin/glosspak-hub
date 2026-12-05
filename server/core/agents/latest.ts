import "server-only";

import type { Db } from "../db";
import { one } from "../sql";

export type StoredBrief = { runId: number; at: string; summary: Partial<Record<"uz-Cyrl" | "ru", string>> };

export function latestBrief(db: Db, agent: string, since: string): StoredBrief | null {
    const r = one<string>(
        db,
        `SELECT json_object('id', id, 'at', started_at, 'brief', json(brief)) FROM agent_runs
          WHERE agent = :a AND status = 'ok' AND brief IS NOT NULL AND substr(started_at, 1, 10) >= :since ORDER BY id DESC LIMIT 1`,
        { a: agent, since },
    );
    if (!r) return null;
    const row = JSON.parse(r) as { id: number; at: string; brief: { summary?: StoredBrief["summary"] } | null };
    return row.brief?.summary ? { runId: row.id, at: row.at, summary: row.brief.summary } : null;
}
