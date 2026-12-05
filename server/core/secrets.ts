import "server-only";

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type SecretName = "ANTHROPIC_API_KEY";

const NAMES: readonly SecretName[] = ["ANTHROPIC_API_KEY"];

export function secretsPath(databasePath: string): string | null {
    return databasePath === ":memory:" ? null : join(dirname(databasePath), "secrets.json");
}

export function readSecrets(databasePath: string): Partial<Record<SecretName, string>> {
    const file = secretsPath(databasePath);
    if (!file || !existsSync(  file)) return {};
    try {
        const raw = JSON.parse(readFileSync(  file, "utf8")) as Record<string, unknown>;
        const out: Partial<Record<SecretName, string>> = {};
        for (const n of NAMES) if (typeof raw[n] === "string" && raw[n]) out[n] = raw[n] as string;
        return out;
    } catch {
        return {};
    }
}

export function writeSecret(databasePath: string, name: SecretName, value: string | null): void {
    const file = secretsPath(databasePath);
    if (!file) throw new Error("secrets.json: xotiradagi bazada saqlab bo'lmaydi");
    const all = readSecrets(databasePath);
    if (value) all[name] = value;
    else delete all[name];
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(all, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
    renameSync(tmp, file);
    try {
        chmodSync(file, 0o600);
    } catch {
    }
}
