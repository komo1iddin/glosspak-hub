import "server-only";

import { existsSync } from "node:fs";
import { join } from "node:path";

import { HubError } from "../errors";
import { configDir, parseYamlFile } from "../settings";
import { CATALOG } from "./catalog";
import type { ModuleManifest } from "./types";

export type * from "./types";

export const BASE = "base";
export const CORE_TABLES = ["users", "user_grants", "sync_log", "sync_requests", "sync_lock", "agent_runs", "agent_starter_picks", "agent_brief_feedback", "hub_audit", "login_failures", "reminders", "reconciliations", "usage_events"] as const;

export class ModuleError extends HubError {
    constructor(message: string) {
        super(message, "module");
        this.name = "ModuleError";
    }
}

export type ManifestLookup = (name: string) => Promise<ModuleManifest>;

export async function manifest(name: string): Promise<ModuleManifest> {
    const loader = Object.hasOwn(CATALOG, name) ? CATALOG[name] : undefined;
    if (loader === undefined) throw new ModuleError(`'${name}' moduli topilmadi (server/modules/${name}/)`);
    if (loader === null) throw new ModuleError(`'${name}' moduli hali TypeScript'ga ko'chirilmagan`);
    const m = await loader();
    if (m.name !== name) throw new ModuleError(`'${name}' papkasidagi manifest nomi boshqa: '${m.name}'`);
    return m;
}

export async function resolve(names: string[], lookup: ManifestLookup = manifest): Promise<ModuleManifest[]> {
    if (new Set(names).size !== names.length) {
        throw new ModuleError(`modul ro'yxatida takror bor: ${JSON.stringify(names)}`);
    }
    if (!names.includes(BASE)) throw new ModuleError(`'${BASE}' moduli doim yoqilgan bo'lishi kerak (config/hub.yaml)`);
    const found = new Map<string, ModuleManifest>();
    for (const n of names) found.set(n, await lookup(n));
    for (const m of found.values()) {
        const depends = m.depends ?? [];
        if (m.name !== BASE && !depends.includes(BASE)) throw new ModuleError(`'${m.name}': depends ichida '${BASE}' bo'lishi kerak`);
        if (m.name === BASE && depends.length) throw new ModuleError(`'${BASE}' boshqa modulga bog'liq bo'lmaydi`);
        const missing = depends.filter((d) => !found.has(d));
        if (missing.length) {
            throw new ModuleError(
                `'${m.name}' moduli ${JSON.stringify(missing)} ga bog'liq, lekin ular config/hub.yaml'da yoqilmagan`,
            );
        }
    }

    const order: ModuleManifest[] = [];
    const state = new Map<string, "visiting" | "done">();
    const visit = (name: string, path: string[]): void => {
        if (state.get(name) === "done") return;
        if (state.get(name) === "visiting") throw new ModuleError("modullar orasida sikl: " + [...path, name].join(" -> "));
        state.set(name, "visiting");
        for (const dep of found.get(name)?.depends ?? []) visit(dep, [...path, name]);
        state.set(name, "done");
        order.push(found.get(name)!);
    };
    for (const n of names) visit(n, []);
    return order;
}

export function enabledNames(hubYaml = join(configDir(), "hub.yaml")): string[] {
    if (!existsSync(  hubYaml)) {
        throw new ModuleError(`${hubYaml} topilmadi: unda yoqilgan modullar ro'yxati bo'lishi kerak (modules: [...])`);
    }
    const raw = (parseYamlFile(hubYaml) ?? {}) as Record<string, unknown>;
    const names = raw.modules;
    if (!Array.isArray(names) || !names.every((n) => typeof n === "string")) {
        throw new ModuleError(`${hubYaml}: 'modules' - modul nomlari ro'yxati bo'lishi kerak`);
    }
    return names;
}

export function pendingModules(hubYaml?: string): string[] {
    return enabledNames(hubYaml).filter((n) => Object.hasOwn(CATALOG, n) && CATALOG[n] === null);
}

export async function load(hubYaml?: string, lookup: ManifestLookup = manifest): Promise<ModuleManifest[]> {
    const pending = new Set(pendingModules(hubYaml));
    const mods = await resolve(
        enabledNames(hubYaml).filter((n) => !pending.has(n)),
        lookup,
    );
    loadedPermissions = [...knownPermissions(mods).keys()];
    return mods;
}

let loadedPermissions: readonly string[] = [];

export function allPermissions(): readonly string[] {
    return loadedPermissions;
}

export function knownPermissions(modules: ModuleManifest[]): Map<string, string> {
    return new Map(modules.flatMap((m) => m.permissions ?? []));
}

export function moduleViews(modules: ModuleManifest[]): Map<string, string> {
    const out = new Map<string, string>();
    for (const m of modules) for (const [name, sqlText] of Object.entries(m.viewSql?.() ?? {})) out.set(name, sqlText);
    return out;
}
