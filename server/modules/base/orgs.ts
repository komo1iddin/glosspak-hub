import "server-only";

import type { Db } from "@/server/core/db";
import { defaultOrgNames } from "@/server/core/settings";
import { casefold, rows } from "@/server/core/sql";

export type Organization = { key: string; name: string };

export function allOrgs(db: Db): Organization[] {
    return rows<Organization>(db, "SELECT key, name FROM organizations ORDER BY name");
}

export function resolve(db: Db, names: string[]): [string[] | null, string[]] {
    const wanted = names.filter(Boolean);
    const orgs = allOrgs(db);
    if (!wanted.length || !orgs.length) return [null, []];
    const byName = new Map(orgs.map((o) => [casefold(o.name.trim()), o.key]));
    const keys = wanted.filter((n) => byName.has(casefold(n))).map((n) => byName.get(casefold(n))!);
    return [keys, wanted.filter((n) => !byName.has(casefold(n)))];
}

export function defaultNames(): string[] {
    return defaultOrgNames();
}

export function defaultKeys(db: Db): string[] | null {
    return resolve(db, defaultNames())[0];
}
