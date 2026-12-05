import "server-only";

import { z } from "zod";

import type { Session } from "@/server/core/auth";
import { ForbiddenError } from "@/server/core/errors";
import { readSecrets, writeSecret } from "@/server/core/secrets";
import { loadSettings } from "@/server/core/settings";

export const KEY_PERMISSION = "assistant.key";
export const KEY_PATTERN = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;
const MODELS_URL = "https://api.anthropic.com/v1/models?limit=1";

export type KeyInfo = { canManage: boolean; source: "app" | "env" | null; last4: string | null };
export type KeyTest = { ok: true } | { ok: false; code: "key_format" | "key_rejected" | "key_unreachable" };

export const keyDeps = {
    fetch: (url: string, init: RequestInit): Promise<Response> => fetch(url, init),
};

export const canManageKey = (s: Session): boolean => s.grants.includes(KEY_PERMISSION);

function need(s: Session): void {
    if (!canManageKey(s)) throw new ForbiddenError("AI kalitini boshqarishga ruxsat yo'q");
}

export function keyInfo(s: Session): KeyInfo {
    const st = loadSettings();
    const canManage = canManageKey(s);
    return { canManage, source: st.anthropicKeySource, last4: canManage && st.anthropicApiKey ? st.anthropicApiKey.slice(-4) : null };
}

export async function testKey(s: Session, raw: unknown): Promise<KeyTest> {
    need(s);
    const body = z.object({ key: z.string().trim().optional() }).safeParse(raw);
    const key = (body.success && body.data.key) || loadSettings().anthropicApiKey;
    if (!key || !KEY_PATTERN.test(key)) return { ok: false, code: "key_format" };
    try {
        const res = await keyDeps.fetch(MODELS_URL, { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" }, signal: AbortSignal.timeout(10_000) });
        if (res.ok) return { ok: true };
        return { ok: false, code: res.status === 401 || res.status === 403 ? "key_rejected" : "key_unreachable" };
    } catch {
        return { ok: false, code: "key_unreachable" };
    }
}

export async function saveKey(s: Session, raw: unknown): Promise<KeyTest> {
    need(s);
    const body = z.object({ key: z.string().trim() }).safeParse(raw);
    if (!body.success) return { ok: false, code: "key_format" };
    const test = await testKey(s, { key: body.data.key });
    if (!test.ok) return test;
    writeSecret(loadSettings().databasePath, "ANTHROPIC_API_KEY", body.data.key);
    return { ok: true };
}

export function removeKey(s: Session): void {
    need(s);
    if (readSecrets(loadSettings().databasePath).ANTHROPIC_API_KEY) writeSecret(loadSettings().databasePath, "ANTHROPIC_API_KEY", null);
}
