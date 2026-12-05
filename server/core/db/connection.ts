import "server-only";

import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type Db = BetterSQLite3Database & { $client: Database.Database };

export const BUSY_TIMEOUT_MS = 60_000;

const g = globalThis as typeof globalThis & { __hubDbs?: Map<string, Db> };
const cache: Map<string, Db> = (g.__hubDbs ??= new Map());

export function openDb(path: string): Db {
    let db = cache.get(path);
    if (db && db.$client.open) return db;
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    const client = new Database(path, { timeout: BUSY_TIMEOUT_MS });
    client.pragma("journal_mode = WAL");
    client.pragma("foreign_keys = ON");
    client.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);
    db = drizzle(client) as Db;
    cache.set(path, db);
    return db;
}

export function closeDb(path: string): void {
    const db = cache.get(path);
    cache.delete(path);
    if (db?.$client.open) db.$client.close();
}

export function closeAllDbs(): void {
    for (const path of [...cache.keys()]) closeDb(path);
}

export function transaction<T>(db: Db, fn: () => T): T {
    return db.$client.transaction(fn).immediate();
}
