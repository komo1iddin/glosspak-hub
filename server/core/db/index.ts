import "server-only";

import { load, moduleViews, type ModuleManifest } from "../registry";
import { loadSettings } from "../settings";
import { openDb, transaction, type Db } from "./connection";
import { migrate } from "./migrate";

export { BUSY_TIMEOUT_MS, closeAllDbs, closeDb, openDb, transaction, type Db } from "./connection";
export { backup, currentTag, dropAllViews, headTag, migrate, migrationsDir } from "./migrate";
export * as coreSchema from "./schema";

export async function initDb(path: string, modules?: ModuleManifest[], migrationsFolder?: string): Promise<string> {
    const mods = modules ?? (await load());
    const views = moduleViews(mods);
    const db = openDb(path);
    const done = await migrate(db, migrationsFolder);
    transaction(db, () => {
        for (const name of views.keys()) db.$client.exec(`DROP VIEW IF EXISTS ${name}`);
        for (const [name, sqlText] of views) db.$client.exec(`CREATE VIEW ${name} AS ${sqlText}`);
    });
    return done;
}

const g = globalThis as typeof globalThis & { __hubReady?: Map<string, Promise<Db>> };
const ready: Map<string, Promise<Db>> = (g.__hubReady ??= new Map());

export function getHubDb(path = loadSettings().databasePath): Promise<Db> {
    let p = ready.get(path);
    if (!p) {
        p = initDb(path).then(() => openDb(path));
        p.catch(() => ready.delete(path));
        ready.set(path, p);
    }
    return p;
}

export function forgetHubDb(path?: string): void {
    if (path) ready.delete(path);
    else ready.clear();
}
