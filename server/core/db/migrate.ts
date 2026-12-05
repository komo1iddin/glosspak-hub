import "server-only";

import { migrate as drizzleMigrate } from "drizzle-orm/better-sqlite3/migrator";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { nowLocal } from "../dates";
import { projectRoot } from "../settings";
import type { Db } from "./connection";

const TABLE = "__drizzle_migrations";

type JournalEntry = { idx: number; when: number; tag: string };

export function migrationsDir(): string {
    return join(projectRoot(), "drizzle");
}

function journal(dir: string): JournalEntry[] {
    const raw = JSON.parse(readFileSync(join(dir, "meta", "_journal.json"), "utf8")) as { entries: JournalEntry[] };
    return raw.entries;
}

export function headTag(dir = migrationsDir()): string {
    const entries = journal(dir);
    return entries[entries.length - 1]?.tag ?? "";
}

function tableNames(db: Db): string[] {
    const rows = db.$client
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as { name: string }[];
    return rows.map((r) => r.name);
}

export function currentTag(db: Db, dir = migrationsDir()): string | null {
    if (!tableNames(db).includes(TABLE)) return null;
    const last = db.$client.prepare(`SELECT MAX(created_at) AS t FROM ${TABLE}`).get() as { t: number | null };
    if (last.t === null) return null;
    const hit = journal(dir).filter((e) => e.when <= Number(last.t));
    return hit[hit.length - 1]?.tag ?? null;
}

function pending(db: Db, dir: string): JournalEntry[] {
    const entries = journal(dir);
    if (!tableNames(db).includes(TABLE)) return entries;
    const last = db.$client.prepare(`SELECT MAX(created_at) AS t FROM ${TABLE}`).get() as { t: number | null };
    return last.t === null ? entries : entries.filter((e) => e.when > Number(last.t));
}

function stamp(d: Date): string {
    return nowLocal(d).replace(/[-:]/g, "").replace(" ", "-");
}

export async function backup(db: Db): Promise<string | null> {
    const file = db.$client.name;
    if (!file || file === ":memory:" || !existsSync(file)) return null;
    const dst = join(dirname(file), `${basename(file)}.bak-${stamp(new Date())}`);
    await db.$client.backup(dst);
    return dst;
}

export function dropAllViews(db: Db): void {
    const views = db.$client.prepare("SELECT name FROM sqlite_master WHERE type = 'view'").all() as { name: string }[];
    for (const v of views) db.$client.exec(`DROP VIEW IF EXISTS "${v.name}"`);
}

export async function migrate(db: Db, dir = migrationsDir()): Promise<string> {
    const target = headTag(dir);
    const todo = pending(db, dir);
    if (!todo.length) return `sxema joriy: ${target}`;
    const tables = tableNames(db);
    if (!tables.length) {
        drizzleMigrate(db, { migrationsFolder: dir });
        return `yangi baza: ${target}`;
    }
    if (!tables.includes(TABLE)) {
        throw new Error(
            `${db.$client.name}: bu baza migratsiya jurnalisiz (${TABLE} yo'q) — eski hub bazasi bo'lishi mumkin. ` +
                "Uni yangi hub bazasi sifatida ishlatib bo'lmaydi; DATABASE_PATH'da boshqa fayl ko'rsating.",
        );
    }
    const from = currentTag(db, dir) ?? "versiyasiz";
    const saved = await backup(db);
    if (saved) console.warn(`baza nusxasi: ${saved}`);
    dropAllViews(db);
    db.$client.pragma("foreign_keys = OFF");
    try {
        drizzleMigrate(db, { migrationsFolder: dir });
        const broken = db.$client.pragma("foreign_key_check") as unknown[];
        if (broken.length) throw new Error(`migratsiyadan keyin ${broken.length} ta buzilgan bog'lanish (foreign_key_check)`);
    } finally {
        db.$client.pragma("foreign_keys = ON");
    }
    return `${from} -> ${target}` + (saved ? ` (nusxa: ${basename(saved)})` : "");
}
