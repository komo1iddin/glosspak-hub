import "server-only";

import type { Db } from "../db/connection";
import { nowLocal } from "../dates";
import { HubError } from "../errors";
import { exec, one, rows } from "../sql";
import { allPermissions } from "../registry";
import { hashPassword } from "./password";

export const LOCALES = ["uz-Cyrl", "ru"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "uz-Cyrl";

export function isLocale(v: unknown): v is Locale {
    return typeof v === "string" && (LOCALES as readonly string[]).includes(v);
}

export type UserRow = {
    id: number;
    username: string;
    password_hash: string;
    is_active: number;
    created_at: string;
    last_login_at: string | null;
    locale: string;
    display_name: string | null;
    employee_key: string;
    own_customers: number;
};

const COLS = "id, username, password_hash, is_active, created_at, last_login_at, locale, display_name, employee_key, own_customers";

export function customerScope(u: Pick<UserRow, "employee_key" | "own_customers">, grantList: readonly string[]): string | null {
    if (grantList.includes(ADMIN_GRANT) || !u.own_customers) return null;
    return u.employee_key;
}

export function findUser(db: Db, username: string): UserRow | null {
    return rows<UserRow>(db, `SELECT ${COLS} FROM users WHERE username = :u`, { u: username })[0] ?? null;
}

export function userById(db: Db, id: number): UserRow | null {
    return rows<UserRow>(db, `SELECT ${COLS} FROM users WHERE id = :id`, { id })[0] ?? null;
}

export function listUsers(db: Db): UserRow[] {
    return rows<UserRow>(db, `SELECT ${COLS} FROM users ORDER BY username`);
}

export const ADMIN_GRANT = "users.admin";

export function effectiveGrants(stored: readonly string[]): string[] {
    if (!stored.includes(ADMIN_GRANT)) return [...stored];
    return [...new Set([...stored, ...allPermissions()])].sort();
}

export function grants(db: Db, userId: number): string[] {
    return rows<{ permission: string }>(db, "SELECT permission FROM user_grants WHERE user_id = :id ORDER BY permission", { id: userId }).map(
        (r) => r.permission,
    );
}

function need(db: Db, username: string): UserRow {
    const u = findUser(db, username);
    if (!u) throw new HubError(`'${username}' topilmadi`, "user_not_found");
    return u;
}

export async function addUser(db: Db, username: string, password: string): Promise<void> {
    if (findUser(db, username)) throw new HubError(`'${username}' allaqachon bor. Parolni o'zgartirish: hub user passwd`, "user_exists");
    const hash = await hashPassword(password);
    exec(db, "INSERT INTO users (username, password_hash, is_active, created_at) VALUES (:u, :h, 1, :t)", { u: username, h: hash, t: nowLocal() });
}

export async function setPassword(db: Db, username: string, password: string): Promise<void> {
    const u = need(db, username);
    const hash = await hashPassword(password);
    exec(db, "UPDATE users SET password_hash = :h, is_active = 1 WHERE id = :id", { h: hash, id: u.id });
}

export function disableUser(db: Db, username: string): void {
    exec(db, "UPDATE users SET is_active = 0 WHERE id = :id", { id: need(db, username).id });
}

export function enableUser(db: Db, username: string): void {
    exec(db, "UPDATE users SET is_active = 1 WHERE id = :id", { id: need(db, username).id });
}

export function setGrant(db: Db, username: string, permission: string, give: boolean, known: Map<string, string>): void {
    const u = need(db, username);
    if (!known.has(permission)) {
        const all = [...known.keys()].join(", ") || "-";
        throw new HubError(`'${permission}' degan ruxsat yo'q. Bor ruxsatlar: ${all} (hub user perms)`, "unknown_permission");
    }
    const have = grants(db, u.id).includes(permission);
    if (give && !have) {
        exec(db, "INSERT INTO user_grants (user_id, permission, granted_at) VALUES (:id, :p, :t)", { id: u.id, p: permission, t: nowLocal() });
    } else if (!give && have) {
        exec(db, "DELETE FROM user_grants WHERE user_id = :id AND permission = :p", { id: u.id, p: permission });
    }
}

export function setUserLocale(db: Db, userId: number, locale: Locale): void {
    exec(db, "UPDATE users SET locale = :l WHERE id = :id", { l: locale, id: userId });
}

export function getHomeLayout(db: Db, userId: number): string[] | null {
    const raw = one<string | null>(db, "SELECT home_layout FROM users WHERE id = :id", { id: userId });
    if (!raw) return null;
    try {
        const v = JSON.parse(raw) as unknown;
        return Array.isArray(v) && v.every((x) => typeof x === "string") ? v : null;
    } catch {
        return null;
    }
}

export function setHomeLayout(db: Db, userId: number, ids: string[] | null): void {
    exec(db, "UPDATE users SET home_layout = :v WHERE id = :id", { v: ids ? JSON.stringify(ids) : null, id: userId });
}

export function touchLogin(db: Db, userId: number): void {
    exec(db, "UPDATE users SET last_login_at = :t WHERE id = :id", { t: nowLocal(), id: userId });
}
