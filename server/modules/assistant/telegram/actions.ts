import "server-only";

import type { Db } from "@/server/core/db";
import type { Settings } from "@/server/core/settings";

import { deps } from "../api";
import type { Bot, TgCallback } from "./botApi";
import { escapeHtml } from "./format";

type Who = { session: { login: string; locale: "uz-Cyrl" | "ru"; grants: string[] } };
type Pending = { prefix: string; data: string; chat: number; messageId: number; text: string };

const waiting = new Map<number, Pending>();

async function handlerFor(data: string | undefined) {
    if (!data) return null;
    const modules = await deps.modules();
    return modules.find((m) => m.telegramActions && data.startsWith(m.telegramActions.prefix))?.telegramActions ?? null;
}

export async function isModuleAction(data: string | undefined): Promise<boolean> {
    return (await handlerFor(data)) !== null;
}

async function settle(bot: Bot, chat: number, messageId: number, text: string, result: string): Promise<void> {
    await bot.editMessageText(chat, messageId, `${text}\n\n<b>${escapeHtml(result)}</b>`, true).catch(() => {});
}

export async function moduleAction(c: { db: Db; bot: Bot; settings: Settings }, cb: TgCallback, who: Who | null): Promise<void> {
    const h = await handlerFor(cb.data);
    const chat = cb.message?.chat.id;
    if (!h || !who || chat === undefined || !cb.message || !cb.data) return c.bot.answerCallbackQuery(cb.id).catch(() => {});
    const text = escapeHtml(cb.message.text ?? "");
    const r = await h.handle({ db: c.db, session: who.session, data: cb.data, reportsDir: c.settings.reportsDir });
    if (r.askReason) {
        waiting.set(cb.from.id, { prefix: h.prefix, data: cb.data, chat, messageId: cb.message.message_id, text });
        await c.bot.answerCallbackQuery(cb.id).catch(() => {});
        await c.bot.sendMessage(chat, escapeHtml(r.text), true);
        return;
    }
    await c.bot.answerCallbackQuery(cb.id, r.text.slice(0, 190)).catch(() => {});
    if (r.ok) await settle(c.bot, chat, cb.message.message_id, text, r.text);
}

export async function reasonReply(c: { db: Db; bot: Bot; settings: Settings }, tgUser: number, text: string, who: Who): Promise<boolean> {
    const p = waiting.get(tgUser);
    if (!p) return false;
    waiting.delete(tgUser);
    const h = await handlerFor(p.data);
    if (!h) return false;
    const r = await h.handle({ db: c.db, session: who.session, data: p.data, reportsDir: c.settings.reportsDir, reason: text });
    await c.bot.sendMessage(p.chat, escapeHtml(r.text), true);
    if (r.ok) await settle(c.bot, p.chat, p.messageId, p.text, r.text);
    return true;
}
