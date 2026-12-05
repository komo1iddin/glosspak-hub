import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { HubError } from "@/server/core/errors";
import type { Translate } from "@/server/core/i18n";

import { chatDocumentsDir, DOCUMENTS_URL } from "../documents";
import type { Emit } from "../loop";
import { AssistantError, type Asked } from "../service";
import type { Bot, Keyboard } from "./botApi";
import { listCharts, takeChart } from "./chart";
import { followupKeyboard, followupsOf } from "./followups";
import { draftText, stripFollowups, stripTags, toTelegram } from "./format";
import { toRichMarkdown } from "./rich";

export const STOP = "stop";

export type ReplyContext = {
    bot: Bot;
    databasePath: string;
    log: (line: string) => void;
    draftEveryMs?: number;
    typingEveryMs?: number;
    stops: Map<number, AbortController>;
    rich?: boolean;
};

export const say = (t: Translate, key: string, values: Record<string, string | number> = {}) => t(`modules.assistant.telegram.${key}`, values);

export function errorText(t: Translate, code: string | undefined, params: Record<string, unknown> = {}): string {
    const key = `assistant.errors.${code ?? "unexpected"}`;
    const values = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, typeof v === "number" ? v : String(v)]));
    const text = t(key, values);
    return text === key ? t("assistant.errors.unexpected") : text;
}

export function answerBody(t: Translate, res: Asked): string {
    if (res.status === "error") return errorText(t, res.errorCode);
    const note = res.status === "ok" || res.status === "waiting_user" ? "" : t(`assistant.status.${res.status}`);
    return [res.plain, note === `assistant.status.${res.status}` ? "" : note].filter(Boolean).join("\n\n");
}

export function documentLinks(text: string): { chatId: number; name: string }[] {
    const re = new RegExp(`${DOCUMENTS_URL}/(\\d+)/([A-Za-z0-9_-]{1,60}-[0-9a-f]{8}\\.xlsx)`, "g");
    const seen = new Set<string>();
    return [...text.matchAll(re)].filter((m) => !seen.has(m[0]) && seen.add(m[0])).map((m) => ({ chatId: Number(m[1]), name: m[2] }));
}

export type Replied = { res: Asked | null; messageId: number };

export async function streamReply(c: ReplyContext, chat: number, tgUser: number, t: Translate, run: (emit: Emit, signal: AbortSignal) => Promise<Asked>): Promise<Replied> {
    const { bot } = c;
    const stop = new AbortController();
    c.stops.set(tgUser, stop);
    const keyboard: Keyboard = [[{ text: say(t, "stop"), data: STOP }]];
    const messageId = await bot.sendMessage(chat, say(t, "working"), false, keyboard);
    let draft = "";
    let shown = "";
    let lastEdit = 0;
    let queue: Promise<void> = Promise.resolve();
    const every = c.draftEveryMs ?? 1500;
    const emit: Emit = (kind, data) => {
        if (kind === "turn_end") draft = "";
        if (kind !== "text") return;
        draft += String(data.text);
        const text = draftText(draft);
        if (!text || text === shown || Date.now() - lastEdit < every || stop.signal.aborted) return;
        lastEdit = Date.now();
        shown = text;
        queue = queue.then(() => bot.editMessageText(chat, messageId, text, false, keyboard)).catch((exc: unknown) => c.log(`telegram: oraliq matn yuborilmadi: ${msg(exc)}`));
    };
    const typing = () => void bot.sendChatAction(chat, "typing").catch(() => {});
    typing();
    const timer = setInterval(typing, c.typingEveryMs ?? 4500);
    let res: Asked | null = null;
    let body: string;
    try {
        res = await run(emit, stop.signal);
        body = answerBody(t, res);
    } catch (exc) {
        if (!(exc instanceof HubError)) c.log(`telegram: javobda kutilmagan xato: ${exc instanceof Error ? (exc.stack ?? exc.message) : String(exc)}`);
        body = exc instanceof AssistantError ? errorText(t, exc.code, exc.params) : errorText(t, exc instanceof HubError ? exc.code : undefined);
    } finally {
        clearInterval(timer);
        if (c.stops.get(tgUser) === stop) c.stops.delete(tgUser);
    }
    await queue;
    if (res?.status === "waiting_user") return { res, messageId };
    const next = res && res.status !== "error" ? followupKeyboard(followupsOf(res.text)) : undefined;
    await deliver(c, chat, messageId, body, next);
    if (res) await sendDocuments(c, chat, res.text, res.chatId);
    if (res) await sendCharts(c, chat, res.chatId);
    return { res, messageId };
}

async function sendCharts(c: ReplyContext, chat: number, chatId: number): Promise<void> {
    if (!c.bot.sendWidget) return;
    const dir = chatDocumentsDir(c.databasePath, chatId);
    for (const name of listCharts(dir)) {
        const w = takeChart(dir, name);
        if (!w) continue;
        try {
            await c.bot.sendWidget(chat, w.html, w.height);
        } catch (exc) {
            c.log(`telegram: grafik yuborilmadi (${name}): ${msg(exc)}`);
        }
    }
}

const msg = (exc: unknown) => (exc instanceof Error ? exc.message : String(exc));

async function deliver(c: ReplyContext, chat: number, messageId: number, body: string, keyboard?: Keyboard): Promise<void> {
    const rich = c.rich !== false && c.bot.editRichMessage ? toRichMarkdown(stripFollowups(body)) : null;
    if (rich) {
        try {
            await c.bot.editRichMessage!(chat, messageId, rich, keyboard);
            return;
        } catch (exc) {
            c.log(`telegram: rich xabar qabul qilinmadi, oddiy HTML yuboriladi: ${msg(exc)}`);
        }
    }
    const parts = toTelegram(body);
    const all = parts.length ? parts : [body || "…"];
    for (const [i, html] of all.entries()) {
        const kb = i === all.length - 1 ? keyboard : undefined;
        const send = (text: string, isHtml: boolean) => (i === 0 ? c.bot.editMessageText(chat, messageId, text, isHtml, kb) : c.bot.sendMessage(chat, text, isHtml, kb).then(() => {}));
        try {
            await send(html, true);
        } catch (exc) {
            c.log(`telegram: HTML qabul qilinmadi, oddiy matn yuboriladi: ${msg(exc)}`);
            await send(stripTags(html), false);
        }
    }
}

async function sendDocuments(c: ReplyContext, chat: number, text: string, chatId: number): Promise<void> {
    for (const d of documentLinks(text).filter((x) => x.chatId === chatId)) {
        try {
            await c.bot.sendDocument(chat, await readFile(join(chatDocumentsDir(c.databasePath, d.chatId), d.name)), d.name);
        } catch (exc) {
            c.log(`telegram: fayl yuborilmadi (${d.name}): ${msg(exc)}`);
        }
    }
}
