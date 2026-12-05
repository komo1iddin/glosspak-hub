import "server-only";

import { HubError } from "@/server/core/errors";

export type TgUser = { id: number; is_bot?: boolean; first_name?: string; last_name?: string; username?: string; language_code?: string };
export type TgChat = { id: number; type: string };
export type TgMessage = { message_id: number; date: number; chat: TgChat; from?: TgUser; text?: string; voice?: { file_id: string; duration: number } };
export type TgCallback = { id: string; from: TgUser; message?: TgMessage; data?: string };
export type TgUpdate = { update_id: number; message?: TgMessage; callback_query?: TgCallback };
export type Keyboard = { text: string; data: string }[][];
export type BotCommand = { command: string; description: string };

export function retryableSend(exc: unknown): boolean {
    return exc instanceof TelegramError && (exc.status === 0 || exc.status === 429 || exc.status >= 500);
}

export class TelegramError extends HubError {
    readonly status: number;

    constructor(message: string, status: number) {
        super(message, "telegram");
        this.name = "TelegramError";
        this.status = status;
    }
}

export type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body: string | FormData; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

type Reply<T> = { ok: boolean; result?: T; description?: string; parameters?: { retry_after?: number } };

export interface Bot {
    getUpdates(offset: number, timeoutS: number, signal?: AbortSignal): Promise<TgUpdate[]>;
    getMe(): Promise<TgUser>;
    sendMessage(chatId: number, text: string, html?: boolean, keyboard?: Keyboard): Promise<number>;
    editMessageText(chatId: number, messageId: number, text: string, html?: boolean, keyboard?: Keyboard): Promise<void>;
    editRichMessage?(chatId: number, messageId: number, markdown: string, keyboard?: Keyboard): Promise<void>;
    sendWidget?(chatId: number, html: string, height?: number): Promise<void>;
    answerCallbackQuery(id: string, text?: string): Promise<void>;
    downloadFile(fileId: string): Promise<Uint8Array>;
    sendDocument(chatId: number, bytes: Uint8Array, filename: string): Promise<void>;
    sendChatAction(chatId: number, action: "typing"): Promise<void>;
    setMyCommands(commands: BotCommand[], languageCode?: string): Promise<void>;
}

const markup = (keyboard?: Keyboard) =>
    keyboard ? { reply_markup: { inline_keyboard: keyboard.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))) } } : {};

export const MESSAGE_LIMIT = 4096;

export class BotApi implements Bot {
    private readonly token: string;
    private readonly fetchFn: FetchFn;

    constructor(token: string, fetchFn: FetchFn = fetch as unknown as FetchFn) {
        if (!token) throw new HubError("TELEGRAM_ASSISTANT_TOKEN .env'da to'ldirilmagan", "telegram_not_configured");
        this.token = token;
        this.fetchFn = fetchFn;
    }

    async call<T>(method: string, params: Record<string, unknown> | FormData, opts: { signal?: AbortSignal; retry?: boolean } = {}): Promise<T> {
        let resp;
        try {
            const form = params instanceof FormData;
            resp = await this.fetchFn(`https://api.telegram.org/bot${this.token}/${method}`, {
                method: "POST",
                headers: form ? {} : { "content-type": "application/json" },
                body: form ? params : JSON.stringify(params),
                signal: opts.signal,
            });
        } catch (exc) {
            if (opts.signal?.aborted) throw exc;
            throw new TelegramError(`Telegram ${method}: ulanib bo'lmadi (${exc instanceof Error ? exc.name : "xato"})`, 0);
        }
        const body = (await resp.json().catch(() => ({ ok: false, description: "javob JSON emas" }))) as Reply<T>;
        if (resp.ok && body.ok) return body.result as T;
        const wait = body.parameters?.retry_after;
        if (resp.status === 429 && wait && opts.retry !== false) {
            await new Promise((r) => setTimeout(r, Math.min(wait, 30) * 1000));
            return this.call<T>(method, params, { ...opts, retry: false });
        }
        throw new TelegramError(`Telegram ${method} ${resp.status}: ${String(body.description ?? "").slice(0, 200)}`, resp.status);
    }

    getUpdates(offset: number, timeoutS: number, signal?: AbortSignal): Promise<TgUpdate[]> {
        return this.call<TgUpdate[]>("getUpdates", { offset, timeout: timeoutS, allowed_updates: ["message", "callback_query"] }, { signal, retry: false });
    }

    getMe(): Promise<TgUser> {
        return this.call<TgUser>("getMe", {});
    }

    async sendMessage(chatId: number, text: string, html = false, keyboard?: Keyboard): Promise<number> {
        const m = await this.call<TgMessage>("sendMessage", { chat_id: chatId, text, link_preview_options: { is_disabled: true }, ...(html ? { parse_mode: "HTML" } : {}), ...markup(keyboard) });
        return m.message_id;
    }

    async editMessageText(chatId: number, messageId: number, text: string, html = false, keyboard?: Keyboard): Promise<void> {
        try {
            await this.call("editMessageText", { chat_id: chatId, message_id: messageId, text, link_preview_options: { is_disabled: true }, ...(html ? { parse_mode: "HTML" } : {}), ...markup(keyboard) });
        } catch (exc) {
            if (exc instanceof TelegramError && exc.status === 400 && /not modified/i.test(exc.message)) return;
            throw exc;
        }
    }

    async editRichMessage(chatId: number, messageId: number, markdown: string, keyboard?: Keyboard): Promise<void> {
        await this.call("editMessageText", { chat_id: chatId, message_id: messageId, rich_message: { markdown }, ...markup(keyboard) });
    }

    async sendWidget(chatId: number, html: string, height?: number): Promise<void> {
        await this.call("sendWidget", { chat_id: chatId, html, ...(height ? { height: Math.min(Math.max(Math.round(height), 50), 600) } : {}) });
    }

    async downloadFile(fileId: string): Promise<Uint8Array> {
        const f = await this.call<{ file_path?: string }>("getFile", { file_id: fileId });
        if (!f.file_path) throw new TelegramError("Telegram getFile: fayl yo'li yo'q", 0);
        let resp;
        try {
            resp = await fetch(`https://api.telegram.org/file/bot${this.token}/${f.file_path}`, { signal: AbortSignal.timeout(60_000) });
        } catch (exc) {
            throw new TelegramError(`Telegram fayli olinmadi (${exc instanceof Error ? exc.name : "xato"})`, 0);
        }
        if (!resp.ok) throw new TelegramError(`Telegram fayli ${resp.status}`, resp.status);
        return new Uint8Array(await resp.arrayBuffer());
    }

    async answerCallbackQuery(id: string, text?: string): Promise<void> {
        await this.call("answerCallbackQuery", { callback_query_id: id, ...(text ? { text } : {}) }, { retry: false });
    }

    async sendDocument(chatId: number, bytes: Uint8Array, filename: string): Promise<void> {
        const form = new FormData();
        form.set("chat_id", String(chatId));
        form.set("document", new Blob([new Uint8Array(bytes)]), filename);
        await this.call("sendDocument", form);
    }

    async sendChatAction(chatId: number, action: "typing"): Promise<void> {
        await this.call("sendChatAction", { chat_id: chatId, action }, { retry: false });
    }

    async setMyCommands(commands: BotCommand[], languageCode?: string): Promise<void> {
        await this.call("setMyCommands", { commands, ...(languageCode ? { language_code: languageCode } : {}) });
    }
}
