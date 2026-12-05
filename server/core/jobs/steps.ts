import "server-only";

import type { Source } from "@/server/connectors/protocol";

import { initDb } from "../db";
import { openDb, type Db } from "../db/connection";
import { isoSeconds, parseDateTime, type IsoDate } from "../dates";
import { load } from "../registry";
import type { JobContext, JobKind, ModuleManifest } from "../registry/types";
import type { Settings } from "../settings";
import { one, rows } from "../sql";
import { lockState, ownerId, runLocked, type RequestStatus, type Trigger } from "./queue";
import { runJobs, type Say } from "./run";
import { loadSchedule, type Schedule } from "./schedule";

export const EXIT = { OK: 0, FAIL: 1, ERROR: 2, PARTIAL: 3 } as const;

export type StepOptions = {
    asOf: IsoDate;
    source?: Source;
    fullHistory?: boolean;
    telegram?: boolean;
    out?: string;
    modules?: ModuleManifest[];
    waitMs?: number;
    trigger?: Trigger;
    say?: Say;
};

export function jobContext(settings: Settings, db: Db, o: StepOptions): JobContext {
    return {
        settings,
        db,
        asOf: o.asOf,
        source: o.source,
        fullHistory: o.fullHistory ?? false,
        telegram: o.telegram ?? false,
        out: o.out,
        errors: [],
    };
}

export async function runSteps(settings: Settings, kinds: readonly JobKind[], o: StepOptions): Promise<number> {
    const modules = o.modules ?? (await load());
    await initDb(settings.databasePath, modules);
    const db = openDb(settings.databasePath);
    const say = o.say ?? console.log;
    const errors = await runLocked(
        db,
        { trigger: o.trigger ?? "cli", owner: ownerId("cli"), waitMs: o.waitMs ?? 30 * 60_000, say },
        (s, signal) => runJobs(modules, { ...jobContext(settings, db, o), signal }, kinds, s),
    );
    if (errors.length) {
        console.error(`XATO: ${errors.length} ta qadam bajarilmadi: ` + errors.join("; "));
        return EXIT.PARTIAL;
    }
    return EXIT.OK;
}

export function lastStart(db: Db): Date | null {
    return parseDateTime(one<string>(db, "SELECT MAX(started_at) FROM sync_log"));
}

export type SyncStatus = {
    available: boolean;
    schedule: Schedule;
    running: boolean;
    status: RequestStatus | null;
    trigger: Trigger | null;
    requestedBy: string;
    requestedAt: string | null;
    startedAt: string | null;
    finishedAt: string | null;
    ok: boolean | null;
    error: string;
    lines: string[];
};

type RequestRow = {
    status: RequestStatus;
    trigger: Trigger;
    requested_by: string;
    started_at: string | null;
    finished_at: string | null;
    error: string;
    lines: string;
};

const iso = (v: string | null) => {
    const d = parseDateTime(v);
    return d ? isoSeconds(d) : null;
};

export function syncStatus(db: Db, settings: Settings, schedule: Schedule = loadSchedule()): SyncStatus {
    const last = rows<RequestRow & { requested_at: string }>(
        db,
        "SELECT status, trigger, requested_by, requested_at, started_at, finished_at, error, lines FROM sync_requests ORDER BY id DESC LIMIT 1",
    )[0];
    const held = Boolean(lockState(db));
    const waitingFresh = (parseDateTime(last?.requested_at)?.getTime() ?? 0) > Date.now() - 60 * 60_000;
    const active = last?.status === "pending" || (last?.status === "waiting" && waitingFresh);
    return {
        available: Boolean(settings.odata.baseUrl),
        schedule,
        running: held || active,
        status: last?.status ?? null,
        trigger: last?.trigger ?? null,
        requestedBy: last?.requested_by ?? "",
        requestedAt: iso(last?.requested_at ?? null),
        startedAt: iso(last?.started_at ?? null),
        finishedAt: iso(last?.finished_at ?? null),
        ok: last?.status === "ok" ? true : last?.status === "error" ? false : null,
        error: last?.error ?? "",
        lines: last ? (JSON.parse(last.lines) as string[]).slice(-20) : [],
    };
}

