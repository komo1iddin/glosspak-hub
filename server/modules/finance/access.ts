import "server-only";

import { canSeeMargin, getSession, hasPermission, type Session } from "@/server/core/auth";
import { today, type IsoDate } from "@/server/core/dates";
import { getHubDb, type Db } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { defaultOrgNames, loadSettings } from "@/server/core/settings";
import type { Orgs } from "@/server/core/sql";
import { orgKeys } from "@/server/core/system";

import { loadRules } from "./jobs";
import type { FinanceRules } from "./rules";

export const PERMISSION = "finance";
export const RECEIVABLES = "finance.receivables";

export class FinanceAccessError extends HubError {
    constructor(code: "unauthorized" | "forbidden") {
        super(code === "unauthorized" ? "Kirish talab qilinadi" : "Moliya bo'limiga ruxsat yo'q", code);
        this.name = "FinanceAccessError";
    }
}

export type FinanceFilters = { org?: readonly string[] | null; dan?: string | null; gacha?: string | null;   sol?: string | null };

export type FinanceContext = { session: Session; db: Db; rules: FinanceRules; orgs: Orgs; dan: string | null; gacha: string | null; compare: "prev" | "yoy"; today: IsoDate };

export function pickOrgs(db: Db, org: readonly string[] | null | undefined): Orgs {
    const picked = (org ?? []).filter(Boolean);
    return picked.length ? [...picked] : orgKeys(db, defaultOrgNames());
}

export async function canViewFinance(session?: Session | null): Promise<boolean> {
    return hasPermission(session === undefined ? await getSession() : session, PERMISSION);
}

export async function financeContext(f: FinanceFilters = {}): Promise<FinanceContext> {
    const session = await getSession();
    if (!session) throw new FinanceAccessError("unauthorized");
    if (!hasPermission(session, PERMISSION)) throw new FinanceAccessError("forbidden");
    const db = await getHubDb(loadSettings().databasePath);
    return { session, db, rules: loadRules(), orgs: pickOrgs(db, f.org), dan: f.dan || null, gacha: f.gacha || null, compare: f.sol === "yil" ? "yoy" : "prev", today: today() };
}

export async function receivablesContext(f: FinanceFilters = {}): Promise<FinanceContext> {
    const session = await getSession();
    if (!session) throw new FinanceAccessError("unauthorized");
    if (!hasPermission(session, PERMISSION) && !hasPermission(session, RECEIVABLES)) throw new FinanceAccessError("forbidden");
    const db = await getHubDb(loadSettings().databasePath);
    return { session, db, rules: loadRules(), orgs: pickOrgs(db, f.org), dan: f.dan || null, gacha: f.gacha || null, compare: f.sol === "yil" ? "yoy" : "prev", today: today() };
}

export async function profitContext(f: FinanceFilters = {}): Promise<FinanceContext> {
    const c = await financeContext(f);
    if (!canSeeMargin(c.session.grants)) throw new FinanceAccessError("forbidden");
    return c;
}
