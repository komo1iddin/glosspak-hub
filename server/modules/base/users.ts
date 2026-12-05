import "server-only";

import { addUser, ADMIN_GRANT, MARGIN_GRANT, disableUser, enableUser, findUser, grants, listUsers, MIN_PASSWORD_LEN, setGrant, setPassword, userById, verifyPassword } from "@/server/core/auth";
import { transaction, type Db } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { exec, one, rows } from "@/server/core/sql";

export const USERS_ADMIN = ADMIN_GRANT;
export const SYNC_RUN = "sync.run";

export const SALES_MARGIN = MARGIN_GRANT;

export const canRunSync = (grants: readonly string[]): boolean => grants.includes(USERS_ADMIN) || grants.includes(SYNC_RUN);
const LOGIN = /^[A-Za-z0-9._-]{3,64}$/;
export const MAX_NAME = 80;

export const ROLES: Record<"leader" | "sales" | "manager" | "finance" | "supply", readonly string[]> = {
    leader: ["analytics.plan", "finance", "assistant", "assistant.telegram", "assistant.web", "reorder.approve", SALES_MARGIN],
    sales: ["analytics.plan", "assistant", "assistant.telegram", "finance.receivables"],
    manager: ["assistant", "assistant.telegram"],
    finance: ["finance", "assistant", "assistant.telegram"],
    supply: ["reorder.transit", "reorder.review", "assistant", "assistant.telegram"],
};
export type RoleId = keyof typeof ROLES;

export type HubUser = { id: number; login: string; name: string; active: boolean; createdAt: string; lastLoginAt: string | null; grants: string[]; employeeKey: string; ownCustomers: boolean };

export function listHubUsers(db: Db): HubUser[] {
    return listUsers(db).map((u) => ({
        id: u.id, login: u.username, name: u.display_name ?? "", active: Boolean(u.is_active), createdAt: u.created_at, lastLoginAt: u.last_login_at, grants: grants(db, u.id),
        employeeKey: u.employee_key, ownCustomers: Boolean(u.own_customers),
    }));
}

export function linkableEmployees(db: Db): { key: string; name: string }[] {
    return rows<{ key: string; name: string }>(db, "SELECT key, name FROM employees ORDER BY name");
}

export function setCustomerScope(db: Db, userId: number, scope: { employeeKey: string; ownCustomers: boolean }): void {
    const u = need(db, userId);
    const key = scope.employeeKey.trim();
    if (key && one<string>(db, "SELECT key FROM employees WHERE key = :k", { k: key }) === null) throw new HubError("1C xodimi topilmadi", "unknown_employee");
    if (scope.ownCustomers && !key) throw new HubError("o'z mijozlari uchun 1C xodimi kerak", "own_without_employee");
    exec(db, "UPDATE users SET employee_key = :k, own_customers = :o WHERE id = :id", { k: key, o: scope.ownCustomers ? 1 : 0, id: u.id });
}

function activeAdmins(db: Db): number[] {
    return listUsers(db).filter((u) => u.is_active && grants(db, u.id).includes(USERS_ADMIN)).map((u) => u.id);
}

function need(db: Db, userId: number) {
    const u = userById(db, userId);
    if (!u) throw new HubError("foydalanuvchi topilmadi", "user_not_found");
    return u;
}

function cleanName(name: string): string {
    const n = name.replace(/\s+/g, " ").trim();
    if ([...n].length > MAX_NAME) throw new HubError("ism juda uzun", "bad_name");
    return n;
}

export function setDisplayName(db: Db, userId: number, name: string): void {
    need(db, userId);
    exec(db, "UPDATE users SET display_name = :n WHERE id = :id", { n: cleanName(name) || null, id: userId });
}

function checkPassword(password: string): void {
    if (password.length < MIN_PASSWORD_LEN) throw new HubError(`parol kamida ${MIN_PASSWORD_LEN} belgi`, "password_too_short");
}

export async function createHubUser(db: Db, known: Map<string, string>, input: { login: string; name: string; password: string; grants: readonly string[] }): Promise<number> {
    const login = input.login.trim();
    if (!LOGIN.test(login)) throw new HubError("login noto'g'ri", "bad_login");
    if (findUser(db, login)) throw new HubError("bunday login bor", "user_exists");
    checkPassword(input.password);
    const bad = input.grants.filter((g) => !known.has(g));
    if (bad.length) throw new HubError(`noma'lum ruxsat: ${bad.join(", ")}`, "unknown_permission");
    await addUser(db, login, input.password);
    const id = findUser(db, login)!.id;
    transaction(db, () => {
        for (const g of new Set(input.grants)) setGrant(db, login, g, true, known);
        exec(db, "UPDATE users SET display_name = :n WHERE id = :id", { n: cleanName(input.name) || null, id });
    });
    return id;
}

export function updateHubUser(db: Db, known: Map<string, string>, actorId: number, userId: number, input: { name: string; grants: readonly string[] }): void {
    const u = need(db, userId);
    const want = new Set(input.grants);
    const bad = [...want].filter((g) => !known.has(g));
    if (bad.length) throw new HubError(`noma'lum ruxsat: ${bad.join(", ")}`, "unknown_permission");
    const before = grants(db, u.id);
    const losesAdmin = before.includes(USERS_ADMIN) && !want.has(USERS_ADMIN);
    if (losesAdmin && userId === actorId) throw new HubError("o'z boshqaruv ruxsatingizni olib bo'lmaydi", "self_admin");
    if (losesAdmin && u.is_active && activeAdmins(db).length <= 1) throw new HubError("oxirgi administrator qolishi kerak", "last_admin");
    transaction(db, () => {
        for (const g of new Set([...before, ...want])) if (known.has(g) && want.has(g) !== before.includes(g)) setGrant(db, u.username, g, want.has(g), known);
        exec(db, "UPDATE users SET display_name = :n WHERE id = :id", { n: cleanName(input.name) || null, id: u.id });
    });
}

export async function resetHubPassword(db: Db, userId: number, password: string): Promise<void> {
    checkPassword(password);
    await setPassword(db, need(db, userId).username, password);
}

export function setHubUserActive(db: Db, actorId: number, userId: number, active: boolean): void {
    const u = need(db, userId);
    if (!active && userId === actorId) throw new HubError("o'zingizni o'chira olmaysiz", "self_disable");
    if (!active && grants(db, u.id).includes(USERS_ADMIN) && activeAdmins(db).length <= 1) throw new HubError("oxirgi administrator qolishi kerak", "last_admin");
    if (active) enableUser(db, u.username);
    else disableUser(db, u.username);
}

export async function changeOwnPassword(db: Db, userId: number, current: string, next: string): Promise<void> {
    const u = need(db, userId);
    if (!(await verifyPassword(current, u.password_hash))) throw new HubError("joriy parol noto'g'ri", "wrong_password");
    checkPassword(next);
    await setPassword(db, u.username, next);
}
