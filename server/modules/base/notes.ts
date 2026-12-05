import "server-only";

import { nowLocal } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { exec, rows } from "@/server/core/sql";

export const NOTE_MAX = 2000;

export type CustomerNote = { id: number; text: string; at: string; author: string; mine: boolean };

export function customerNotes(db: Db, customerKey: string, userId: number): CustomerNote[] {
    return rows<{ id: number; text: string; at: string; author: string | null; user_id: number }>(
        db,
        `SELECT n.id, n.text, n.created_at AS at, COALESCE(NULLIF(u.display_name, ''), u.username) AS author, n.user_id
         FROM base_customer_notes n LEFT JOIN users u ON u.id = n.user_id
         WHERE n.customer_key = :k ORDER BY n.created_at DESC, n.id DESC`,
        { k: customerKey },
    ).map((r) => ({ id: r.id, text: r.text, at: r.at, author: r.author ?? "-", mine: r.user_id === userId }));
}

export function addCustomerNote(db: Db, customerKey: string, userId: number, text: string): void {
    const t = text.trim();
    if (!t) throw new HubError("izoh bo'sh", "empty_note");
    if (t.length > NOTE_MAX) throw new HubError("izoh juda uzun", "note_too_long");
    exec(db, "INSERT INTO base_customer_notes (customer_key, user_id, text, created_at) VALUES (:k, :u, :t, :a)", { k: customerKey, u: userId, t, a: nowLocal() });
}

export function removeCustomerNote(db: Db, id: number, userId: number, admin: boolean): boolean {
    return Number(exec(db, `DELETE FROM base_customer_notes WHERE id = :id${admin ? "" : " AND user_id = :u"}`, { id, u: userId }).changes) > 0;
}
