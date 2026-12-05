import "server-only";

import { readFile } from "node:fs/promises";
import { basename } from "node:path";

import { HubError } from "./errors";

const API = (token: string, method: string) => `https://api.telegram.org/bot${token}/${method}`;

export type FetchLike = (url: string, init: { method: string; body: FormData | URLSearchParams; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

async function post(f: FetchLike, url: string, body: FormData | URLSearchParams, timeoutMs: number): Promise<void> {
    const resp = await f(url, { method: "POST", body, signal: AbortSignal.timeout(timeoutMs) });
    if (!resp.ok) throw new HubError(`Telegram ${resp.status}: ${(await resp.text()).slice(0, 200)}`, "telegram");
}

export async function sendReport(
    token: string,
    chatId: string,
    text: string,
    filePath?: string | null,
    timeoutMs = 30_000,
    f: FetchLike = fetch as unknown as FetchLike,
): Promise<void> {
    if (!token || !chatId) throw new HubError("TELEGRAM_BOT_TOKEN va TELEGRAM_CHAT_ID .env'da to'ldirilmagan", "telegram_not_configured");
    await post(f, API(token, "sendMessage"), new URLSearchParams({ chat_id: chatId, text }), timeoutMs);
    if (filePath) {
        const form = new FormData();
        form.set("chat_id", chatId);
        form.set("document", new Blob([new Uint8Array(await readFile(filePath))]), basename(filePath));
        await post(f, API(token, "sendDocument"), form, timeoutMs);
    }
}
