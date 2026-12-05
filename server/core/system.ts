import "server-only";

import { latestReconciliation } from "./reconcile";

import { getHubDb } from "./db";
import type { Db } from "./db/connection";
import { isoSeconds, parseDateTime } from "./dates";
import { loadSchedule, type Schedule } from "./jobs/schedule";
import { load } from "./registry";
import type { Contribution, ModuleManifest } from "./registry/types";
import { defaultOrgNames, loadSettings, staleHours } from "./settings";
import { casefold, one, rows, type Orgs, type Row } from "./sql";

export type Meta = {
    modules: string[];
    organizations: { key: string; name: string; isDefault: boolean }[];
    freshness: { lastOkAt: string | null; state: "fresh" | "stale" | "error" };
    check: { at: string | null; ok: boolean | null; mismatches: number };
};

function contributions(modules: ModuleManifest[], attr: "meta" | "status", db: Db): Row {
    let out: Row = {};
    for (const m of modules) {
        const fn: Contribution | undefined = m[attr];
        if (fn) out = { ...out, ...fn(db) };
    }
    return out;
}

export function orgKeys(db: Db, names: string[]): Orgs {
    const wanted = names.filter(Boolean);
    const have = rows<{ key: string; name: string }>(db, "SELECT key, name FROM organizations");
    if (!wanted.length || !have.length) return null;
    const byName = new Map(have.map((r) => [casefold(r.name.trim()), r.key]));
    const missing = wanted.filter((n) => !byName.has(casefold(n)));
    if (missing.length) {
        console.warn(`hub.yaml dashboard.organizations: 1C'da bunday organizatsiya yo'q: ${missing.join(", ")}`);
    }
    return wanted.filter((n) => byName.has(casefold(n))).map((n) => byName.get(casefold(n))!);
}

export type Freshness = { last_sync: string | null; stale: boolean; failed: boolean };

export function missedSchedule(s: Schedule, now: Date, lastOk: Date | null): boolean {
    const weekday = now.getDay() || 7;
    if (s.intervalMinutes <= 0 || !s.weekdays.includes(weekday)) return false;
    if (!(s.startHour <= now.getHours() && now.getHours() < s.endHour)) return false;
    const windowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), s.startHour).getTime();
    const since = Math.max(windowStart, lastOk?.getTime() ?? 0);
    return now.getTime() - since > 2 * s.intervalMinutes * 60_000;
}

export function freshness(db: Db, hours: number, now: Date = new Date(), schedule?: Schedule): Freshness {
    const failedSources = one<number>(
        db,
        "SELECT COUNT(*) FROM sync_log s WHERE s.status = 'error' AND s.id = (SELECT MAX(id) FROM sync_log WHERE source = s.source)",
    ) ?? 0;
    const ok = parseDateTime(one<string>(db, "SELECT MAX(finished_at) FROM sync_log WHERE status = 'ok'"));
    return {
        last_sync: ok ? isoSeconds(ok) : null,
        stale: ok === null || now.getTime() - ok.getTime() > hours * 3_600_000 || (schedule !== undefined && missedSchedule(schedule, now, ok)),
        failed: failedSources > 0,
    };
}

export function freshnessState(f: Freshness): Meta["freshness"] {
    return { lastOkAt: f.last_sync, state: f.failed ? "error" : f.stale ? "stale" : "fresh" };
}

export function organizations(db: Db, defaults: Orgs): Meta["organizations"] {
    const list = rows<{ key: string; name: string }>(db, "SELECT key, name FROM organizations ORDER BY name").map((r) => ({
        key: r.key,
        name: r.name,
        isDefault: defaults === null || defaults.includes(r.key),
    }));
    return list.sort((a, b) => Number(!a.isDefault) - Number(!b.isDefault) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export function meta(db: Db, modules: ModuleManifest[], hours: number, defaults: Orgs): Meta & Row {
    return {
        ...contributions(modules, "meta", db),
        modules: modules.map((m) => m.name),
        organizations: organizations(db, defaults),
        freshness: freshnessState(freshness(db, hours, new Date(), loadSchedule())),
        check: checkState(db),
    };
}

function checkState(db: Db): Meta["check"] {
    const r = latestReconciliation(db);
    return r ? { at: r.runAt.slice(0, 19), ok: r.ok, mismatches: r.rows.filter((x) => !x.ok).length } : { at: null, ok: null, mismatches: 0 };
}

export type SyncLogRow = { id: number; startedAt: string | null; finishedAt: string | null; source: string; status: string; error: string };

export function status(db: Db, modules: ModuleManifest[], now: Date = new Date()): Row & { lastSync: string | null; errors7d: number; syncLog: SyncLogRow[] } {
    const log = rows<{ id: number; started_at: string | null; finished_at: string | null; source: string; status: string; error: string }>(
        db,
        "SELECT id, started_at, finished_at, source, status, error FROM sync_log ORDER BY id DESC LIMIT 30",
    );
    const weekAgo = now.getTime() - 7 * 86_400_000;
    const iso = (v: string | null) => {
        const d = parseDateTime(v);
        return d ? isoSeconds(d) : null;
    };
    const ok = log.filter((r) => r.status === "ok");
    return {
        ...contributions(modules, "status", db),
        lastSync: ok.length ? iso(ok[0].finished_at) : null,
        errors7d: log.filter((r) => r.status === "error" && (parseDateTime(r.started_at)?.getTime() ?? now.getTime()) >= weekAgo).length,
        syncLog: log.map((r) => ({ id: r.id, startedAt: iso(r.started_at), finishedAt: iso(r.finished_at), source: r.source, status: r.status, error: r.error })),
    };
}

export async function getMeta(): Promise<Meta> {
    const settings = loadSettings();
    const db = await getHubDb(settings.databasePath);
    const modules = await load();
    const m = meta(db, modules, staleHours(), orgKeys(db, defaultOrgNames()));
    return { modules: m.modules, organizations: m.organizations, freshness: m.freshness, check: m.check };
}
