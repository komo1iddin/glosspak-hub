import "server-only";

import { nowLocal } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { exec, rows } from "@/server/core/sql";

export const ALIVE_MS = 90_000;

export type BotStatus = { username: string | null; startedAt: string | null; heartbeatAt: string | null; lastMessageAt: string | null; running: boolean };

type Row = { username: string | null; started_at: string | null; heartbeat_at: string | null; last_message_at: string | null };

export function botStarted(db: Db, username: string, now = new Date()): void {
    const at = nowLocal(now);
    exec(
        db,
        `INSERT INTO assistant_telegram_bot (id, username, started_at, heartbeat_at) VALUES (1, :u, :n, :n)
         ON CONFLICT (id) DO UPDATE SET username = :u, started_at = :n, heartbeat_at = :n`,
        { u: username, n: at },
    );
}

export function botBeat(db: Db, message = false, now = new Date()): void {
    const at = nowLocal(now);
    exec(db, `UPDATE assistant_telegram_bot SET heartbeat_at = :n${message ? ", last_message_at = :n" : ""} WHERE id = 1`, { n: at });
}

export function botStopped(db: Db): void {
    exec(db, "UPDATE assistant_telegram_bot SET heartbeat_at = NULL WHERE id = 1");
}

export function botStatus(db: Db, now = new Date()): BotStatus {
    const r = rows<Row>(db, "SELECT username, started_at, heartbeat_at, last_message_at FROM assistant_telegram_bot WHERE id = 1")[0];
    const beat = r?.heartbeat_at ? new Date(r.heartbeat_at.replace(" ", "T")) : null;
    return {
        username: r?.username ?? null,
        startedAt: r?.started_at ?? null,
        heartbeatAt: r?.heartbeat_at ?? null,
        lastMessageAt: r?.last_message_at ?? null,
        running: Boolean(beat && now.getTime() - beat.getTime() <= ALIVE_MS),
    };
}
