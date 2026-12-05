import "server-only";

import { makeSource } from "@/server/connectors";
import type { Source } from "@/server/connectors/protocol";

import { initDb } from "../db";
import { openDb } from "../db/connection";
import { dailyBackup, hasDailyBackup } from "../db/backups";
import { today } from "../dates";
import { errorMessage } from "../errors";
import { load } from "../registry";
import type { Settings } from "../settings";
import { BEAT_MS, workerBeat, workerStopped } from "./heartbeat";
import { failRequest, lockState, nextPending, ownerId, runLocked, SyncBusyError, type Trigger } from "./queue";
import { KINDS, runJobs, type Say } from "./run";
import { runDueAgents } from "../agents";
import { due, loadReconcileHour, loadReconcileWindow, loadSchedule, reconcileDays, reconcileDue, scheduleText, type Schedule } from "./schedule";
import { latestReconciliation, reconcile } from "../reconcile";
import { jobContext, lastStart } from "./steps";
import { reportError } from "../errorLog";

export type WorkerOptions = {
    signal?: AbortSignal;
    pollMs?: number;
    scheduleCheckMs?: number;
    schedule?: Schedule;
    source?: () => Source;
    say?: Say;
    backup?: boolean;
    reconcileHour?: number;
};

const RECONCILE_RETRY_MS = 15 * 60_000;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
        if (signal?.aborted) return resolve();
        const t = setTimeout(done, ms);
        function done() {
            clearTimeout(t);
            signal?.removeEventListener("abort", done);
            resolve();
        }
        signal?.addEventListener("abort", done, { once: true });
    });
}

export async function refreshOnce(
    settings: Settings,
    trigger: Trigger,
    opts: { requestId?: number; requestedBy?: string; source?: () => Source; say?: Say } = {},
): Promise<string[]> {
    const modules = await load();
    await initDb(settings.databasePath, modules);
    const db = openDb(settings.databasePath);
    const source = opts.source?.() ?? makeSource("odata", settings);
    return runLocked(
        db,
        { trigger, owner: ownerId("worker"), requestId: opts.requestId, requestedBy: opts.requestedBy, say: opts.say },
        (say, signal) => runJobs(modules, { ...jobContext(settings, db, { asOf: today(), source }), signal }, KINDS, say),
    );
}

export async function runWorker(settings: Settings, opts: WorkerOptions = {}): Promise<void> {
    const say = opts.say ?? console.log;
    const pollMs = opts.pollMs ?? 5_000;
    const scheduleCheckMs = opts.scheduleCheckMs ?? 30_000;
    const schedule = opts.schedule ?? loadSchedule();
    await initDb(settings.databasePath);
    const db = openDb(settings.databasePath);
    say(`1C'dan yangilash: ${scheduleText(schedule)}`);
    let lastCheck = Date.now();
    const run = async (trigger: Trigger, requestId?: number, requestedBy?: string) => {
        try {
            const errors = await refreshOnce(settings, trigger, { requestId, requestedBy, source: opts.source, say });
            say(errors.length ? `Yangilash tugadi, ${errors.length} ta qadam bajarilmadi` : "Yangilash tugadi");
            try {
                for (const r of await runDueAgents(db, settings, await load())) say(`Agent ${r.agent}: ${r.status}${r.reason ? ` (${r.reason})` : ""}`);
            } catch (exc) {
                reportError("worker.agents", exc);
            }
        } catch (exc) {
            if (exc instanceof SyncBusyError) {
                say("Boshqa yangilash ketyapti (hub run?) — keyinroq");
                return;
            }
            reportError("worker.refresh", exc, { trigger, requestId });
            if (requestId !== undefined) failRequest(db, requestId, errorMessage(exc));
        }
    };
    let lastBeat = 0;
    const beat = () => {
        if (Date.now() - lastBeat < BEAT_MS) return;
        lastBeat = Date.now();
        try {
            workerBeat(settings.databasePath);
        } catch (exc) {
            console.error("worker tirik belgisi yozilmadi:", errorMessage(exc));
        }
    };
    const backup = async () => {
        if (hasDailyBackup(settings.databasePath)) return;
        try {
            const res = await dailyBackup(db);
            if (res) say(`Baza nusxasi: ${res.file}${res.removed.length ? ` (${res.removed.length} ta eski nusxa o'chirildi)` : ""}`);
        } catch (exc) {
            reportError("worker.backup", exc);
        }
    };
    const reconcileHour = opts.reconcileHour ?? (opts.source ? -1 : loadReconcileHour());
    let reconcileTried = 0;
    const nightly = async () => {
        if (!reconcileDue(reconcileHour, new Date(), latestReconciliation(db)?.runAt ?? null)) return;
        if (Date.now() - reconcileTried < RECONCILE_RETRY_MS) return;
        reconcileTried = Date.now();
        try {
            const modules = await load();
            const source = opts.source?.() ?? makeSource("odata", settings);
            const asOf = today();
            await runLocked(db, { trigger: "schedule", owner: ownerId("worker"), say }, async (s, signal) => {
                const resync = async () => {
                    const errors = await runJobs(modules, { ...jobContext(settings, db, { asOf, source }), signal }, ["sync"], s);
                    if (errors.length) s(`Qayta yuklash: ${errors.length} ta qadam bajarilmadi`);
                };
                const res = await reconcile(db, modules, source, asOf, { resync, windowDays: reconcileDays(loadReconcileWindow(), new Date()) });
                const bad = res.rows.filter((r) => !r.ok);
                s(bad.length ? `1C bilan solishtirildi: ${bad.length} ta farq (${bad.map((r) => `${r.control} ${r.period}`).join(", ")})` : "1C bilan solishtirildi: farq yo'q");
                return [];
            });
        } catch (exc) {
            if (exc instanceof SyncBusyError) return;
            reportError("worker.reconcile", exc);
        }
    };
    while (!opts.signal?.aborted) {
        beat();
        if (opts.backup ?? !opts.source) await backup();
        await nightly();
        try {
            const req = lockState(db) ? undefined : nextPending(db);
            if (req) {
                say(`"Hozir yangilash" so'rovi #${req.id} (${req.requested_by || "-"})`);
                await run(req.trigger, req.id, req.requested_by);
            } else if (req === null && Date.now() - lastCheck >= scheduleCheckMs) {
                lastCheck = Date.now();
                if (due(schedule, new Date(), lastStart(db))) await run("schedule");
            }
        } catch (exc) {
            reportError("worker.loop", exc);
        }
        await sleep(pollMs, opts.signal);
    }
    workerStopped(settings.databasePath);
}
