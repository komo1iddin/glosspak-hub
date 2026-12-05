import "server-only";

import { addUser, disableUser, enableUser, findUser, grants, listUsers, MIN_PASSWORD_LEN, setGrant, setPassword, userById } from "@/server/core/auth";
import { transaction, type Db } from "@/server/core/db";
import { HubError } from "@/server/core/errors";

import { logAudit } from "./audit";
import { today } from "@/server/core/dates";
import { getPlans, planMonths, setPlans } from "./plans";
import { knownCategories, scopeOf, setScope } from "./scope";

export const ADMIN_PERMISSION = "portal.admin";
export const MANAGEABLE = ["portal", "portal.debtors", "portal.stock", "portal.sales", "portal.orders", "portal.fulfil"] as const;
const KNOWN = new Map<string, string>(MANAGEABLE.map((g) => [g, g]));
const LOGIN = /^[A-Za-z0-9._-]{3,64}$/;

export type PortalUser = { id: number; login: string; active: boolean; lastLoginAt: string | null; createdAt: string; grants: string[]; scope: string[];   plans: Record<string, number> };

export function isManageable(userGrants: readonly string[]): boolean {
    return userGrants.includes("portal") && userGrants.every((g) => KNOWN.has(g));
}

function need(db: Db, userId: number): { id: number; username: string } {
    const u = userById(db, userId);
    if (!u || !isManageable(grants(db, u.id))) throw new HubError("foydalanuvchi boshqarilmaydi", "not_manageable");
    return { id: u.id, username: u.username };
}

export function listPortalUsers(db: Db): PortalUser[] {
    return listUsers(db)
        .map((u) => ({ u, g: grants(db, u.id) }))
        .filter(({ g }) => isManageable(g))
        .map(({ u, g }) => ({ id: u.id, login: u.username, active: Boolean(u.is_active), lastLoginAt: u.last_login_at, createdAt: u.created_at, grants: g, scope: scopeOf(db, u.id), plans: getPlans(db, u.id, planMonths(today())) }));
}

export async function createPortalUser(db: Db, actorId: number, login: string, password: string): Promise<number> {
    const name = login.trim();
    if (!LOGIN.test(name)) throw new HubError("login noto'g'ri", "bad_login");
    if (findUser(db, name)) throw new HubError("bunday login bor", "user_exists");
    await addUser(db, name, password);
    setGrant(db, name, "portal", true, KNOWN);
    const id = findUser(db, name)!.id;
    logAudit(db, actorId, "admin_user_create", name);
    return id;
}

export function updatePortalUser(db: Db, actorId: number, userId: number, input: { grants: readonly string[]; scope: readonly string[]; plans?: readonly { month: string; amount: number | null }[] }): void {
    const u = need(db, userId);
    const want = new Set([...input.grants, "portal"]);
    const bad = [...want].filter((g) => !KNOWN.has(g));
    if (bad.length) throw new HubError(`ruxsat boshqarilmaydi: ${bad.join(", ")}`, "unknown_permission");
    const unknown = input.scope.filter((c) => !knownCategories(db).includes(c));
    if (unknown.length) throw new HubError(`noma'lum kategoriya: ${unknown.join(", ")}`, "unknown_category");
    const before = grants(db, u.id);
    const beforeScope = scopeOf(db, u.id);
    transaction(db, () => {
        for (const g of MANAGEABLE) if (want.has(g) !== before.includes(g)) setGrant(db, u.username, g, want.has(g), KNOWN);
        setScope(db, u.username, input.scope);
        if (input.plans?.length) setPlans(db, actorId, u.id, u.username, input.plans);
    });
    const added = [...want].filter((g) => !before.includes(g));
    const removed = before.filter((g) => !want.has(g));
    const nextScope = [...new Set(input.scope)].sort();
    const parts = [
        ...(added.length ? [`+${added.join(",+")}`] : []),
        ...(removed.length ? [`-${removed.join(",-")}`] : []),
        ...(JSON.stringify(nextScope) !== JSON.stringify([...beforeScope].sort()) ? [`doira: ${nextScope.join(", ") || "-"}`] : []),
    ];
    logAudit(db, actorId, "admin_user_update", `${u.username}${parts.length ? ` ${parts.join(" ")}` : ""}`);
}

export async function setPortalPassword(db: Db, actorId: number, userId: number, password: string): Promise<void> {
    const u = need(db, userId);
    await setPassword(db, u.username, password);
    logAudit(db, actorId, "admin_user_password", u.username);
}

export function setPortalActive(db: Db, actorId: number, userId: number, active: boolean): void {
    const u = need(db, userId);
    if (active) enableUser(db, u.username);
    else disableUser(db, u.username);
    logAudit(db, actorId, active ? "admin_user_enable" : "admin_user_disable", u.username);
}

export { MIN_PASSWORD_LEN };
