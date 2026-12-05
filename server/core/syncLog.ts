import "server-only";

import type { Db } from "./db/connection";
import { rows } from "./sql";

export type SyncLogExportRow = { id: number; startedAt: string | null; finishedAt: string | null; source: string; status: string; error: string };

export function syncLogRows(db: Db, limit = 500): SyncLogExportRow[] {
    return rows<{ id: number; started_at: string | null; finished_at: string | null; source: string; status: string; error: string | null }>(
        db,
        "SELECT id, started_at, finished_at, source, status, error FROM sync_log ORDER BY id DESC LIMIT :n",
        { n: Math.max(1, Math.floor(limit)) },
    ).map((r) => ({ id: r.id, startedAt: r.started_at, finishedAt: r.finished_at, source: r.source, status: r.status, error: r.error ?? "" }));
}
