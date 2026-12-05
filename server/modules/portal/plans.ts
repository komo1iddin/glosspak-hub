import "server-only";

import { nowLocal } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { exec, rows } from "@/server/core/sql";

import { logAudit } from "./audit";
import { shiftMonth } from "./stats";

export const MAX_PLAN = 1e13;
export const PLAN_MONTHS_AHEAD = 2;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const currentMonth = (today: string): string => today.slice(0, 7);

export const planMonths = (today: string): string[] => Array.from({ length: PLAN_MONTHS_AHEAD + 1 }, (_, i) => shiftMonth(currentMonth(today), i));

export function getPlans(db: Db, userId: number, months: readonly string[]): Record<string, number> {
    if (!months.length) return {};
    return Object.fromEntries(rows<{ month: string; amount: number }>(db, "SELECT month, amount FROM portal_plans WHERE user_id = :u AND month IN :ms", { u: userId, ms: [...months] }).map((r) => [r.month, r.amount]));
}

export function setPlans(db: Db, actorId: number, userId: number, login: string, plans: readonly { month: string; amount: number | null }[]): void {
    const before = getPlans(db, userId, plans.map((p) => p.month));
    const changes: string[] = [];
    for (const p of plans) {
        if (!MONTH.test(p.month)) throw new HubError("oy noto'g'ri", "bad_plan");
        const amount = p.amount ?? 0;
        if (!Number.isFinite(amount) || amount < 0 || amount > MAX_PLAN) throw new HubError("reja summasi noto'g'ri", "bad_plan");
        const rounded = Math.round(amount);
        if ((before[p.month] ?? 0) === rounded) continue;
        if (rounded === 0) exec(db, "DELETE FROM portal_plans WHERE user_id = :u AND month = :m", { u: userId, m: p.month });
        else exec(db, "INSERT INTO portal_plans (user_id, month, amount, updated_by, updated_at) VALUES (:u, :m, :a, :by, :t) ON CONFLICT (user_id, month) DO UPDATE SET amount = :a, updated_by = :by, updated_at = :t", { u: userId, m: p.month, a: rounded, by: actorId || null, t: nowLocal() });
        changes.push(`${p.month}: ${rounded || "-"}`);
    }
    if (changes.length) logAudit(db, actorId, "admin_user_plan", `${login} ${changes.join(", ")}`);
}
