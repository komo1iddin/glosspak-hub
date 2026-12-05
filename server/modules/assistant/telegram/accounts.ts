import "server-only";

import { randomBytes } from "node:crypto";

import { customerScope, effectiveGrants, grants, isLocale, DEFAULT_LOCALE, userById, type Session } from "@/server/core/auth";
import { nowLocal } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { exec, rows } from "@/server/core/sql";

export const CODE_TTL_MS = 30 * 60_000;

export const TELEGRAM_PERMISSION = "assistant.telegram";

export const TELEGRAM_ADMIN_PERMISSION = "assistant.telegram.admin";

export type TelegramLink = {
    userId: number;
    tgUserId: number | null;
    chatId: number | null;
    linkedAt: string | null;
    tgUsername: string | null;
    tgName: string | null;
    voiceOff: boolean;
};

export type TgProfile = { username?: string | null; name?: string | null };

type Row = {
    user_id: number;
    tg_user_id: number | null;
    chat_id: number | null;
    linked_at: string | null;
    code_expires_at: string | null;
    tg_username: string | null;
    tg_name: string | null;
    voice_off: number;
};

const COLS = "user_id, tg_user_id, chat_id, linked_at, code_expires_at, tg_username, tg_name, voice_off";
const toLink = (r: Row): TelegramLink => ({
    userId: r.user_id, tgUserId: r.tg_user_id, chatId: r.chat_id, linkedAt: r.linked_at,
    tgUsername: r.tg_username, tgName: r.tg_name, voiceOff: Boolean(r.voice_off),
});

export function newLinkCode(db: Db, userId: number, now = new Date()): string {
    const code = randomBytes(18).toString("base64url");
    const expires = nowLocal(new Date(now.getTime() + CODE_TTL_MS));
    exec(
        db,
        `INSERT INTO assistant_telegram (user_id, link_code, code_expires_at) VALUES (:u, :c, :e)
         ON CONFLICT (user_id) DO UPDATE SET link_code = :c, code_expires_at = :e`,
        { u: userId, c: code, e: expires },
    );
    return code;
}

export function linkByCode(db: Db, code: string, tgUserId: number, now = new Date(), profile: TgProfile = {}): number | null {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(code)) return null;
    const row = rows<Row>(db, `SELECT ${COLS} FROM assistant_telegram WHERE link_code = :c`, { c: code })[0];
    if (!row || !row.code_expires_at || row.code_expires_at < nowLocal(now)) return null;
    exec(db, "UPDATE assistant_telegram SET tg_user_id = NULL, chat_id = NULL, linked_at = NULL WHERE tg_user_id = :t AND user_id <> :u", { t: tgUserId, u: row.user_id });
    exec(
        db,
        "UPDATE assistant_telegram SET tg_user_id = :t, linked_at = :n, link_code = NULL, code_expires_at = NULL, chat_id = NULL, tg_username = :un, tg_name = :nm WHERE user_id = :u",
        { t: tgUserId, n: nowLocal(now), u: row.user_id, un: profile.username ?? null, nm: profile.name ?? null },
    );
    forgetContact(db, tgUserId);
    return row.user_id;
}

export function linkByTelegram(db: Db, tgUserId: number): TelegramLink | null {
    const row = rows<Row>(db, `SELECT ${COLS} FROM assistant_telegram WHERE tg_user_id = :t`, { t: tgUserId })[0];
    return row ? toLink(row) : null;
}

export function linkOfUser(db: Db, userId: number): TelegramLink | null {
    const row = rows<Row>(db, `SELECT ${COLS} FROM assistant_telegram WHERE user_id = :u`, { u: userId })[0];
    return row ? toLink(row) : null;
}

export function touchProfile(db: Db, tgUserId: number, profile: TgProfile): void {
    exec(db, "UPDATE assistant_telegram SET tg_username = :un, tg_name = :nm WHERE tg_user_id = :t", { t: tgUserId, un: profile.username ?? null, nm: profile.name ?? null });
}

export function setVoiceOff(db: Db, userId: number, off: boolean): void {
    exec(db, "UPDATE assistant_telegram SET voice_off = :v WHERE user_id = :u", { v: off ? 1 : 0, u: userId });
}

export function pendingUntil(db: Db, userId: number, now = new Date()): string | null {
    const r = rows<{ e: string | null }>(db, "SELECT code_expires_at AS e FROM assistant_telegram WHERE user_id = :u AND link_code IS NOT NULL", { u: userId })[0];
    return r?.e && r.e >= nowLocal(now) ? r.e : null;
}

export function revokeCode(db: Db, userId: number): void {
    exec(db, "UPDATE assistant_telegram SET link_code = NULL, code_expires_at = NULL WHERE user_id = :u", { u: userId });
}

export type TelegramContact = { tgUserId: number; username: string | null; name: string | null; reason: "unlinked" | "bad_code"; attempts: number; firstSeenAt: string; lastSeenAt: string };

export function noteContact(db: Db, tgUserId: number, profile: TgProfile, reason: TelegramContact["reason"], now = new Date()): void {
    exec(
        db,
        `INSERT INTO assistant_telegram_contacts (tg_user_id, username, name, reason, first_seen_at, last_seen_at) VALUES (:t, :un, :nm, :r, :n, :n)
         ON CONFLICT (tg_user_id) DO UPDATE SET username = :un, name = :nm, reason = :r, attempts = attempts + 1, last_seen_at = :n`,
        { t: tgUserId, un: profile.username ?? null, nm: profile.name ?? null, r: reason, n: nowLocal(now) },
    );
}

export function forgetContact(db: Db, tgUserId: number): void {
    exec(db, "DELETE FROM assistant_telegram_contacts WHERE tg_user_id = :t", { t: tgUserId });
}

export function contacts(db: Db): TelegramContact[] {
    return rows<{ tg_user_id: number; username: string | null; name: string | null; reason: string; attempts: number; first_seen_at: string; last_seen_at: string }>(
        db,
        "SELECT tg_user_id, username, name, reason, attempts, first_seen_at, last_seen_at FROM assistant_telegram_contacts ORDER BY last_seen_at DESC",
    ).map((r) => ({ tgUserId: r.tg_user_id, username: r.username, name: r.name, reason: r.reason === "bad_code" ? "bad_code" : "unlinked", attempts: r.attempts, firstSeenAt: r.first_seen_at, lastSeenAt: r.last_seen_at }));
}

export function setChat(db: Db, userId: number, chatId: number | null): void {
    exec(db, "UPDATE assistant_telegram SET chat_id = :c WHERE user_id = :u", { c: chatId, u: userId });
}

export function unlink(db: Db, userId: number): boolean {
    return Number(exec(db, "DELETE FROM assistant_telegram WHERE user_id = :u", { u: userId }).changes) > 0;
}

export function linkedAccounts(db: Db): (TelegramLink & { login: string })[] {
    return rows<Row & { username: string }>(
        db,
        `SELECT t.user_id, t.tg_user_id, t.chat_id, t.linked_at, t.code_expires_at, t.tg_username, t.tg_name, t.voice_off, u.username FROM assistant_telegram t
         JOIN users u ON u.id = t.user_id WHERE t.tg_user_id IS NOT NULL ORDER BY u.username`,
    ).map((r) => ({ ...toLink(r), login: r.username }));
}

export function sessionOf(db: Db, userId: number): Session | null {
    const u = userById(db, userId);
    if (!u || !u.is_active) return null;
    const stored = grants(db, u.id);
    return { login: u.username, name: u.username, locale: isLocale(u.locale) ? u.locale : DEFAULT_LOCALE, grants: effectiveGrants(stored), scope: customerScope(u, stored) };
}
