import "server-only";

import type { Db } from "../db/connection";
import { nowLocal } from "../dates";
import { errorMessage } from "../errors";
import type { Job, JobContext, JobKind, ModuleManifest } from "../registry/types";
import { exec } from "../sql";
import { reportError } from "../errorLog";

export const KINDS: readonly JobKind[] = ["sync", "calc", "notify"];

export type Say = (line: string) => void;

export function recordSyncLog(db: Db, sourceName: string, startedAt: string, res: object | null, error = ""): void {
    exec(
        db,
        `INSERT INTO sync_log (source, started_at, finished_at, status, stats, error)
         VALUES (:source, :started, :finished, :status, :stats, :error)`,
        {
            source: sourceName,
            started: startedAt,
            finished: nowLocal(),
            status: error ? "error" : "ok",
            stats: JSON.stringify(res ? { ...res } : {}),
            error,
        },
    );
}

async function call(job: Job, ctx: JobContext): Promise<string[]> {
    return [...((await job.run(ctx)) ?? [])];
}

export async function runJobs(
    modules: ModuleManifest[],
    ctx: JobContext,
    kinds: readonly JobKind[] = KINDS,
    say: Say = console.log,
): Promise<string[]> {
    const errors: string[] = [];
    for (const kind of kinds) {
        for (const m of modules) {
            for (const job of (m.jobs ?? []).filter((j) => (j.kind ?? "sync") === kind)) {
                ctx.signal?.throwIfAborted();
                try {
                    for (const line of await call(job, ctx)) say(line);
                } catch (exc) {
                    if (job.critical || ctx.signal?.aborted) throw exc;
                    reportError(`job.${m.name}.${job.name}`, exc);
                    errors.push(`${m.title}: ${errorMessage(exc)}`);
                    say(`  ! ${m.title} (${job.name}) xatosi: ${errorMessage(exc)}`);
                }
            }
        }
    }
    return [...errors, ...ctx.errors];
}
