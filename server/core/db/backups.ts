import "server-only";

import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import Database from "better-sqlite3";

import { nowLocal } from "../dates";
import type { Db } from "./connection";

export const KEEP_DAYS = 14;
export const KEEP_MIGRATION_COPIES = 5;

export type BackupResult = { file: string; copy: string | null; removed: string[] };

function dayStamp(d: Date): string {
    return nowLocal(d).slice(0, 10).replace(/-/g, "");
}

export function backupDir(databasePath: string): string {
    return join(dirname(databasePath), "backups");
}

function prefix(databasePath: string): string {
    return basename(databasePath).replace(/\.db$/, "");
}

export function hasDailyBackup(databasePath: string, now = new Date()): boolean {
    return existsSync(join(backupDir(databasePath), `${prefix(databasePath)}-${dayStamp(now)}.db`));
}

export function rotateBackups(databasePath: string, now = new Date(), keepDays = KEEP_DAYS): string[] {
    const removed: string[] = [];
    const dir = backupDir(databasePath);
    const pre = `${prefix(databasePath)}-`;
    if (existsSync(dir)) {
        const cutoff = dayStamp(new Date(now.getTime() - keepDays * 86_400_000));
        for (const f of readdirSync(dir)) {
            const m = f.startsWith(pre) ? /^(\d{8})\.db(-shm|-wal)?$/.exec(f.slice(pre.length)) : null;
            if (m && m[1] <= cutoff) {
                rmSync(join(dir, f), { force: true });
                removed.push(f);
            }
        }
    }
    const home = dirname(databasePath);
    const bak = `${basename(databasePath)}.bak-`;
    if (existsSync(home)) {
        const copies = readdirSync(home)
            .filter((f) => f.startsWith(bak))
            .sort((a, b) => statSync(join(home, b)).mtimeMs - statSync(join(home, a)).mtimeMs);
        for (const f of copies.slice(KEEP_MIGRATION_COPIES)) {
            rmSync(join(home, f), { force: true });
            removed.push(f);
        }
    }
    return removed;
}

export async function dailyBackup(db: Db, opts: { now?: Date; copyDir?: string; force?: boolean } = {}): Promise<BackupResult | null> {
    const file = db.$client.name;
    if (!file || file === ":memory:" || !existsSync(file)) return null;
    const now = opts.now ?? new Date();
    const dir = backupDir(file);
    mkdirSync(dir, { recursive: true });
    const dst = join(dir, `${prefix(file)}-${dayStamp(now)}.db`);
    if (opts.force || !existsSync(dst)) await db.$client.backup(dst);
    let copy: string | null = null;
    const copyDir = opts.copyDir ?? process.env.HUB_BACKUP_COPY_DIR;
    if (copyDir) {
        mkdirSync(copyDir, { recursive: true });
        copy = join(copyDir, basename(dst));
        copyFileSync(dst, copy);
        rotateBackups(join(copyDir, basename(file)), now);
    }
    return { file: dst, copy, removed: rotateBackups(file, now) };
}

export function verifyBackup(file: string): { ok: boolean; tables: number; error?: string } {
    try {
        const conn = new Database(file, { readonly: true, fileMustExist: true });
        try {
            const check = conn.pragma("integrity_check", { simple: true }) as string;
            const tables = (conn.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number }).n;
            return { ok: check === "ok", tables, error: check === "ok" ? undefined : check };
        } finally {
            conn.close();
        }
    } catch (exc) {
        return { ok: false, tables: 0, error: exc instanceof Error ? exc.message : String(exc) };
    }
}
