import "server-only";

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { nowLocal } from "./dates";
import { projectRoot } from "./settings";

export type ErrorEntry = { at: string; where: string; message: string; stack?: string; context?: Record<string, unknown> };

export function errorLogPath(): string {
    return process.env.HUB_ERROR_LOG ?? join(projectRoot(), "logs", "hub-errors.jsonl");
}

export function reportError(where: string, exc: unknown, context?: Record<string, unknown>, now = new Date()): void {
    const message = exc instanceof Error ? exc.message : String(exc);
    console.error(`${where}:`, exc);
    try {
        const file = errorLogPath();
        mkdirSync(join(file, ".."), { recursive: true });
        const entry: ErrorEntry = { at: nowLocal(now), where, message, ...(exc instanceof Error && exc.stack ? { stack: exc.stack } : {}), ...(context ? { context } : {}) };
        appendFileSync(file, `${JSON.stringify(entry)}\n`, "utf8");
    } catch {
    }
}

export function readErrors(since: string, file = errorLogPath()): ErrorEntry[] {
    if (!existsSync(file)) return [];
    const out: ErrorEntry[] = [];
    for (const line of readFileSync(file, "utf8").split("\n")) {
        if (!line.trim()) continue;
        try {
            const e = JSON.parse(line) as ErrorEntry;
            if (e.at >= since) out.push(e);
        } catch {
        }
    }
    return out;
}
