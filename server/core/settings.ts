import "server-only";

import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

import { DEFAULT_LOCALE, LOCALES, type Locale } from "./auth/users";
import { HubError } from "./errors";
import { readSecrets } from "./secrets";

export function projectRoot(): string {
    return resolve(  process.env.HUB_ROOT || process.cwd());
}

export function configDir(): string {
    return resolve(  process.env.HUB_CONFIG_DIR || join(projectRoot(), "config"));
}

export type ODataSettings = {
    baseUrl: string;
    user: string;
    password: string;
    timeoutSec: number;
    pageSize: number;
    verifySsl: boolean;
};

export type Settings = {
    odata: ODataSettings;
    databasePath: string;
    reportsDir: string;
    telegramBotToken: string;
    telegramChatId: string;
    telegramLocale: Locale;
    telegramAssistantToken: string;
    sttUrl: string;
    sttSamplesDir: string;
    webSecretKey: string;
    webHttpsOnly: boolean;
    webTrustProxy: boolean;
    webRequire2fa: boolean;
    anthropicApiKey: string;
    anthropicKeySource: "app" | "env" | null;
};

const bool = (fallback: boolean) =>
    z
        .string()
        .optional()
        .transform((v, ctx) => {
            const s = (v ?? "").trim().toLowerCase();
            if (s === "") return fallback;
            if (["1", "true", "yes", "on"].includes(s)) return true;
            if (["0", "false", "no", "off"].includes(s)) return false;
            ctx.addIssue({ code: "custom", message: `true yoki false bo'lishi kerak: ${v}` });
            return z.NEVER;
        });

const str = z.string().optional().default("");
const int = (fallback: number) =>
    z
        .string()
        .optional()
        .transform((v, ctx) => {
            if (v === undefined || v === "") return fallback;
            const n = Number(v);
            if (!Number.isInteger(n)) {
                ctx.addIssue({ code: "custom", message: `butun son bo'lishi kerak: ${v}` });
                return z.NEVER;
            }
            return n;
        });

const envSchema = z.object({
    ODATA_BASE_URL: str,
    ODATA_USER: str,
    ODATA_PASSWORD: str,
    ODATA_TIMEOUT_SEC: int(60),
    ODATA_PAGE_SIZE: int(1000),
    ODATA_VERIFY_SSL: bool(true),
    DATABASE_PATH: z.string().optional().default(""),
    REPORTS_DIR: z.string().optional().default(""),
    TELEGRAM_BOT_TOKEN: str,
    TELEGRAM_CHAT_ID: str,
    TELEGRAM_ASSISTANT_TOKEN: str,
    STT_URL: str,
    STT_SAMPLES_DIR: str,
    TELEGRAM_LOCALE: z.preprocess((v) => (v === "" ? undefined : v), z.enum(LOCALES).optional().default(DEFAULT_LOCALE)),
    WEB_SECRET_KEY: str,
    WEB_HTTPS_ONLY: bool(false),
    WEB_TRUST_PROXY: bool(false),
    WEB_REQUIRE_2FA: bool(false),
    ANTHROPIC_API_KEY: str,
});

export function envFilePath(): string | null {
    const v = process.env.HUB_ENV_FILE;
    return v === undefined ? join(projectRoot(), ".env") : v || null;
}

export function loadEnvFile(file: string | null = envFilePath()): void {
    if (!file || !existsSync(  file)) return;
    const parsed = parseEnv(readFileSync(  file, "utf8"));
    for (const [k, v] of Object.entries(parsed)) {
        if (process.env[k] === undefined && v !== undefined) process.env[k] = v;
    }
}

function fromRoot(p: string, fallback: string): string {
    const value = p || fallback;
    if (value === ":memory:") return value;
    return isAbsolute(value) ? value : join(projectRoot(), value);
}

export function loadSettings(envFile?: string): Settings {
    loadEnvFile(envFile);
    const parsed = envSchema.safeParse(process.env);
    if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new HubError(`.env: ${issue?.path.join(".")}: ${issue?.message}`, "config");
    }
    const e = parsed.data;
    const databasePath = fromRoot(e.DATABASE_PATH, join("data", "hub.db"));
    const appKey = readSecrets(databasePath).ANTHROPIC_API_KEY ?? "";
    return {
        odata: {
            baseUrl: e.ODATA_BASE_URL.replace(/\/+$/, ""),
            user: e.ODATA_USER,
            password: e.ODATA_PASSWORD,
            timeoutSec: e.ODATA_TIMEOUT_SEC,
            pageSize: e.ODATA_PAGE_SIZE,
            verifySsl: e.ODATA_VERIFY_SSL,
        },
        databasePath,
        reportsDir: fromRoot(e.REPORTS_DIR, "reports"),
        telegramBotToken: e.TELEGRAM_BOT_TOKEN,
        telegramChatId: e.TELEGRAM_CHAT_ID,
        telegramLocale: e.TELEGRAM_LOCALE,
        telegramAssistantToken: e.TELEGRAM_ASSISTANT_TOKEN,
        sttUrl: e.STT_URL,
        sttSamplesDir: e.STT_SAMPLES_DIR ? fromRoot(e.STT_SAMPLES_DIR, "") : "",
        webSecretKey: e.WEB_SECRET_KEY,
        webHttpsOnly: e.WEB_HTTPS_ONLY,
        webTrustProxy: e.WEB_TRUST_PROXY,
        webRequire2fa: e.WEB_REQUIRE_2FA,
        anthropicApiKey: appKey || e.ANTHROPIC_API_KEY,
        anthropicKeySource: appKey ? "app" : e.ANTHROPIC_API_KEY ? "env" : null,
    };
}

export type YamlObject = Record<string, unknown>;

export function parseYamlFile(path: string): unknown {
    return parseYaml(readFileSync(  path, "utf8"), { version: "1.1" });
}

export function yamlBool(value: unknown, name: string, fallback: boolean): boolean {
    if (value === undefined || value === null) return fallback;
    if (typeof value !== "boolean") throw new HubError(`${name}: true yoki false bo'lishi kerak: ${JSON.stringify(value)}`, "config");
    return value;
}

export function loadYaml(name: string): YamlObject {
    const raw = parseYamlFile(join(configDir(), name));
    return raw && typeof raw === "object" ? (raw as YamlObject) : {};
}

export function loadYamlIfExists(name: string): YamlObject {
    return existsSync(join(configDir(), name)) ? loadYaml(name) : {};
}

export function loadModuleConfig(name: string): YamlObject {
    return loadYamlIfExists(`modules/${name}.yaml`);
}

export function names(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const pyStr = (v: unknown) => (v === null || v === undefined ? "None" : typeof v === "boolean" ? (v ? "True" : "False") : String(v));
    return value.map((v) => pyStr(v).trim()).filter((v) => v !== "");
}

function splitCsvLine(line: string): string[] {
    const out: string[] = [];
    let cur = "";
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (quoted) {
            if (ch === '"' && line[i + 1] === '"') {
                cur += '"';
                i++;
            } else if (ch === '"') quoted = false;
            else cur += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === ",") {
            out.push(cur);
            cur = "";
        } else cur += ch;
    }
    out.push(cur);
    return out;
}

export function readCsv(name: string): Record<string, string>[] {
    const path = join(configDir(), name);
    if (!existsSync(path)) return [];
    const lines = readFileSync(path, "utf8")
        .replace(/^﻿/, "")
        .split(/\r?\n/)
        .filter((ln) => ln.trim() && !ln.trimStart().startsWith("#"));
    if (lines.length <= 1) return [];
    const header = splitCsvLine(lines[0]);
    return lines.slice(1).map((ln) => {
        const cells = splitCsvLine(ln);
        const row: Record<string, string> = {};
        header.forEach((k, i) => {
            if (k) row[k.trim()] = (cells[i] ?? "").trim();
        });
        return row;
    });
}

function dashboard(): YamlObject {
    const d = loadYamlIfExists("hub.yaml").dashboard;
    return d && typeof d === "object" ? (d as YamlObject) : {};
}

export function defaultOrgNames(): string[] {
    return names(dashboard().organizations);
}

export function staleHours(): number {
    const v = dashboard().stale_hours;
    return v === undefined || v === null ? 26 : Number(v);
}
