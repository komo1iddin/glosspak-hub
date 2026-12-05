import "server-only";

import { findUser } from "@/server/core/auth";
import { nowLocal } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { exec, rows } from "@/server/core/sql";

export function scopeOf(db: Db, userId: number): string[] {
    return rows<{ category: string }>(db, "SELECT category FROM portal_scopes WHERE user_id = :id ORDER BY category", { id: userId }).map((r) => r.category);
}

export function narrow(scope: readonly string[], requested: readonly string[] | null | undefined): string[] {
    if (!requested?.length) return [...scope];
    const outside = requested.filter((c) => !scope.includes(c));
    if (outside.length) throw new HubError(`doiradan tashqari kategoriya: ${outside.join(", ")}`, "out_of_scope");
    return [...new Set(requested)];
}

export function knownCategories(db: Db): string[] {
    return rows<{ category: string }>(db, "SELECT DISTINCT category FROM products WHERE category <> '' ORDER BY category").map((r) => r.category);
}

export function setScope(db: Db, username: string, categories: readonly string[]): string[] {
    const u = findUser(db, username);
    if (!u) throw new HubError(`'${username}' topilmadi`, "user_not_found");
    const known = new Set(knownCategories(db));
    const unknown = categories.filter((c) => !known.has(c));
    if (unknown.length) throw new HubError(`noma'lum kategoriya: ${unknown.join(", ")}. Bor kategoriyalar: ${[...known].join(", ") || "-"}`, "unknown_category");
    const next = [...new Set(categories)];
    exec(db, "DELETE FROM portal_scopes WHERE user_id = :id", { id: u.id });
    for (const category of next) exec(db, "INSERT INTO portal_scopes (user_id, category, created_at) VALUES (:id, :c, :t)", { id: u.id, c: category, t: nowLocal() });
    return next;
}
