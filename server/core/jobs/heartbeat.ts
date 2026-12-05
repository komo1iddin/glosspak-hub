import "server-only";

import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { Db } from "../db/connection";
import { lockState } from "./queue";

export const WORKER_ALIVE_MS = 60_000;
export const BEAT_MS = 15_000;

export type WorkerStatus = { running: boolean; lastBeatAt: string | null };

const beatFile = (databasePath: string) => join(dirname(databasePath), "worker.heartbeat");

export function workerBeat(databasePath: string, now = new Date()): void {
    const file = beatFile(databasePath);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, now.toISOString());
}

export function workerStopped(databasePath: string): void {
    try {
        writeFileSync(beatFile(databasePath), "");
    } catch {
    }
}

export function workerStatus(db: Db, databasePath: string, now = new Date()): WorkerStatus {
    let last: Date | null = null;
    try {
        const text = readFileSync(beatFile(databasePath), "utf8").trim();
        last = text ? new Date(text) : null;
        if (last && Number.isNaN(last.getTime())) last = null;
        if (!last) statSync(beatFile(databasePath));
    } catch {
        last = null;
    }
    const beatFresh = Boolean(last && now.getTime() - last.getTime() <= WORKER_ALIVE_MS);
    const holding = lockState(db)?.owner.startsWith("worker:") ?? false;
    return { running: beatFresh || holding, lastBeatAt: last ? last.toISOString() : null };
}
