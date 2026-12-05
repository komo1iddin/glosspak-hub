import "server-only";

import { hostname } from "node:os";

import { transaction, type Db } from "../db/connection";
import { nowLocal } from "../dates";
import { errorMessage, HubError } from "../errors";
import { exec, one, rows } from "../sql";
import type { Say } from "./run";

export type Trigger = "manual" | "schedule" | "cli";
export type RequestStatus = "pending" | "waiting" | "running" | "ok" | "error";

const LOCK = "sync";
export const LOCK_STALE_MS = 10 * 60_000;
export const HEARTBEAT_MS = 30_000;
const KEEP_LINES = 200;

export function ownerId(kind: string): string {
    return `${kind}:${hostname()}:${process.pid}`;
}

type LockRow = { owner: string; request_id: number | null; acquired_at: string; heartbeat_at: string };

const utcNow = () => new Date().toISOString();

function fresh(row: LockRow | undefined, now = Date.now()): row is LockRow {
    const beat = row ? Date.parse(row.heartbeat_at) : NaN;
    return Boolean(row && !Number.isNaN(beat) && now - beat < LOCK_STALE_MS);
}

export function lockState(db: Db): LockRow | null {
    const row = rows<LockRow>(db, "SELECT owner, request_id, acquired_at, heartbeat_at FROM sync_lock WHERE name = :n", { n: LOCK })[0];
    return fresh(row) ? row : null;
}

export function tryAcquire(db: Db, owner: string, requestId: number | null): boolean {
    return transaction(db, () => {
        const held = lockState(db);
        if (held && held.owner !== owner) return false;
        exec(
            db,
            `INSERT INTO sync_lock (name, owner, request_id, acquired_at, heartbeat_at) VALUES (:n, :o, :r, :t, :t)
             ON CONFLICT(name) DO UPDATE SET owner = excluded.owner, request_id = excluded.request_id,
               acquired_at = excluded.acquired_at, heartbeat_at = excluded.heartbeat_at`,
            { n: LOCK, o: owner, r: requestId, t: utcNow() },
        );
        exec(
            db,
            `UPDATE sync_requests SET status = 'error', error = 'worker_lost', finished_at = :t
             WHERE status = 'running' AND (:r IS NULL OR id != :r)`,
            { t: nowLocal(), r: requestId },
        );
        return true;
    });
}

export function heartbeat(db: Db, owner: string): boolean {
    return exec(db, "UPDATE sync_lock SET heartbeat_at = :t WHERE name = :n AND owner = :o", { t: utcNow(), n: LOCK, o: owner }).changes === 1;
}

export function release(db: Db, owner: string): void {
    exec(db, "DELETE FROM sync_lock WHERE name = :n AND owner = :o", { n: LOCK, o: owner });
}

export class LockLostError extends HubError {
    constructor() {
        super("Yangilash qulfi yo'qoldi (boshqa jarayon oldi) — ish to'xtatildi", "lock_lost");
        this.name = "LockLostError";
    }
}

export function failRequest(db: Db, id: number, error: string): boolean {
    const sql = "UPDATE sync_requests SET status = 'error', error = :e, finished_at = :t WHERE id = :id AND status = 'pending'";
    return exec(db, sql, { e: error, t: nowLocal(), id }).changes === 1;
}

export class SyncBusyError extends HubError {
    constructor() {
        super("Yangilash allaqachon ketyapti", "sync_running");
        this.name = "SyncBusyError";
    }
}

export function requestRun(db: Db, requestedBy: string, trigger: Trigger = "manual"): number {
    return transaction(db, () => {
        exec(db, "UPDATE sync_requests SET status = 'error', error = 'abandoned' WHERE status = 'waiting' AND requested_at < :cut", {
            cut: nowLocal(new Date(Date.now() - 60 * 60_000)),
        });
        const waiting = one<number>(db, "SELECT COUNT(*) FROM sync_requests WHERE status IN ('pending', 'waiting')") ?? 0;
        if (waiting || lockState(db)) throw new SyncBusyError();
        return insertRequest(db, requestedBy, trigger, "pending");
    });
}

export function cancelPending(db: Db): boolean {
    const sql = "UPDATE sync_requests SET status = 'error', error = 'cancelled', finished_at = :t WHERE status = 'pending'";
    return exec(db, sql, { t: nowLocal() }).changes > 0;
}

function insertRequest(db: Db, by: string, trigger: Trigger, status: RequestStatus): number {
    const sql = "INSERT INTO sync_requests (requested_at, requested_by, trigger, status) VALUES (:t, :by, :tr, :st)";
    return Number(exec(db, sql, { t: nowLocal(), by, tr: trigger, st: status }).lastInsertRowid);
}

export function nextPending(db: Db): { id: number; trigger: Trigger; requested_by: string } | null {
    return (
        rows<{ id: number; trigger: Trigger; requested_by: string }>(
            db,
            "SELECT id, trigger, requested_by FROM sync_requests WHERE status = 'pending' ORDER BY id LIMIT 1",
        )[0] ?? null
    );
}

export type RunOptions = {
    trigger: Trigger;
    owner: string;
    requestId?: number;
    requestedBy?: string;
    waitMs?: number;
    say?: Say;
    heartbeatMs?: number;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runLocked(db: Db, opts: RunOptions, fn: (say: Say, signal: AbortSignal) => Promise<string[]>): Promise<string[]> {
    const id = opts.requestId ?? insertRequest(db, opts.requestedBy ?? "", opts.trigger, "waiting");
    const deadline = Date.now() + (opts.waitMs ?? 0);
    let warned = false;
    while (!tryAcquire(db, opts.owner, id)) {
        if (Date.now() >= deadline) {
            if (opts.requestId === undefined) exec(db, "DELETE FROM sync_requests WHERE id = :id", { id });
            throw new SyncBusyError();
        }
        if (!warned) (opts.say ?? console.log)("Boshqa yangilash ketyapti, tugashi kutilyapti...");
        warned = true;
        await sleep(2_000);
    }
    const took = exec(db, "UPDATE sync_requests SET status = 'running', started_at = :t WHERE id = :id AND status IN ('pending', 'waiting')", {
        t: nowLocal(),
        id,
    }).changes;
    if (took !== 1) {
        release(db, opts.owner);
        throw new HubError(`so'rov #${id} allaqachon olingan yoki bekor qilingan`, "request_taken");
    }
    const lost = new AbortController();
    const lines: string[] = [];
    const say: Say = (line) => {
        lost.signal.throwIfAborted();
        lines.push(line);
        opts.say?.(line);
        exec(db, "UPDATE sync_requests SET lines = :l WHERE id = :id", { l: JSON.stringify(lines.slice(-KEEP_LINES)), id });
    };
    const timer = setInterval(() => {
        try {
            if (!heartbeat(db, opts.owner)) lost.abort(new LockLostError());
        } catch (exc) {
            console.warn("qulf belgisini yangilab bo'lmadi:", errorMessage(exc));
        }
    }, opts.heartbeatMs ?? HEARTBEAT_MS);
    timer.unref?.();
    let status: RequestStatus = "error";
    let error = "";
    try {
        const errors = await fn(say, lost.signal);
        lost.signal.throwIfAborted();
        status = errors.length ? "error" : "ok";
        error = errors.join("; ");
        return errors;
    } catch (exc) {
        error = lost.signal.aborted ? "lock_lost" : errorMessage(exc);
        throw lost.signal.aborted ? lost.signal.reason : exc;
    } finally {
        clearInterval(timer);
        exec(db, "UPDATE sync_requests SET status = :s, error = :e, finished_at = :t WHERE id = :id", {
            s: status,
            e: error,
            t: nowLocal(),
            id,
        });
        release(db, opts.owner);
    }
}
