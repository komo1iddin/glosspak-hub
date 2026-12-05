import "server-only";

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createTranslator } from "use-intl/core";

import type { Locale } from "./auth/users";
import { projectRoot } from "./settings";

export type Messages = Record<string, unknown>;

export function messagesDir(): string {
    return process.env.HUB_MESSAGES_DIR || join(projectRoot(), "messages");
}

const cache = new Map<string, Messages>();

export function loadMessages(locale: Locale, dir = messagesDir(), fresh = process.env.NODE_ENV !== "production"): Messages {
    const file = join(dir, `${locale}.json`);
    if (!fresh && cache.has(file)) return cache.get(file)!;
    const messages = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Messages) : {};
    const featuresDir = join(dir, "features");
    if (existsSync(featuresDir)) {
        const suffix = `.${locale}.json`;
        for (const name of readdirSync(featuresDir).sort()) {
            if (!name.endsWith(suffix)) continue;
            const ns = name.slice(0, -suffix.length);
            if (ns in messages) throw new Error(`messages: "${ns}" ham ${locale}.json'da, ham features/${name}'da`);
            messages[ns] = JSON.parse(readFileSync(join(featuresDir, name), "utf8"));
        }
    }
    const modulesDir = join(dir, "modules");
    if (existsSync(modulesDir)) {
        const suffix = `.${locale}.json`;
        const modules: Messages = { ...((messages.modules as Messages | undefined) ?? {}) };
        for (const name of readdirSync(modulesDir).sort()) {
            if (name.endsWith(suffix)) modules[name.slice(0, -suffix.length)] = JSON.parse(readFileSync(join(modulesDir, name), "utf8"));
        }
        if (Object.keys(modules).length) messages.modules = modules;
    }
    cache.set(file, messages);
    return messages;
}

export type Translate = (key: string, values?: Record<string, string | number | Date>) => string;

export function withCompareYoy(messages: Messages): Messages {
    const overlay = messages.compareYoy;
    return overlay && typeof overlay === "object" ? (mergeDeep(messages, overlay as Messages) as Messages) : messages;
}

function mergeDeep(base: Messages, over: Messages): Messages {
    const out: Messages = { ...base };
    for (const [k, v] of Object.entries(over)) {
        const b = out[k];
        out[k] = v && typeof v === "object" && b && typeof b === "object" ? mergeDeep(b as Messages, v as Messages) : v;
    }
    return out;
}

export function translator(locale: Locale, opts: { dir?: string; messages?: Messages; timeZone?: string; compare?: "prev" | "yoy" } = {}): Translate {
    const base = opts.messages ?? loadMessages(locale, opts.dir);
    const messages = opts.compare === "yoy" ? withCompareYoy(base) : base;
    const t = createTranslator({
        locale,
        messages,
        timeZone: opts.timeZone ?? "Asia/Tashkent",
        onError: (e) => console.warn(`i18n (${locale}): ${e.message}`),
        getMessageFallback: ({ namespace, key }) => [namespace, key].filter(Boolean).join("."),
    });
    return (key, values) => (t as unknown as (k: string, v?: Record<string, unknown>) => string)(key, values);
}
