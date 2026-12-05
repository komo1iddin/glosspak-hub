import type { Bot, Keyboard, TgCallback } from "./botApi";
import { escapeHtml } from "./format";

export const FOLLOW = "fu:";
const MAX = 3;
const MAX_LEN = 120;

const plain = (s: string) => s.replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, "$1").replace(/[*_`]/g, "").trim();

export function followupsOf(text: string): string[] {
    const m = text.match(/<followups>([\s\S]*?)<\/followups>/);
    if (!m) return [];
    return m[1]
        .split("\n")
        .map((line) => plain(line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "")))
        .filter((line) => line.length > 0 && line.length <= MAX_LEN)
        .slice(0, MAX);
}

export function followupKeyboard(questions: string[]): Keyboard | undefined {
    return questions.length ? questions.map((q, i) => [{ text: q, data: `${FOLLOW}${i}` }]) : undefined;
}

export const isFollowup = (data: string | undefined): boolean => Boolean(data?.startsWith(FOLLOW));

type Markup = { reply_markup?: { inline_keyboard?: { text: string; callback_data?: string }[][] } };

export async function askFollowup(bot: Bot, cb: TgCallback, chat: number, ask: (question: string) => Promise<void>): Promise<void> {
    const question = pickedFollowup(cb);
    await bot.answerCallbackQuery(cb.id).catch(() => {});
    if (!question) return;
    await bot.sendMessage(chat, `➡️ <i>${escapeHtml(question)}</i>`, true).catch(() => {});
    await ask(question);
}

export function pickedFollowup(cb: TgCallback): string | null {
    const rows = (cb.message as Markup | undefined)?.reply_markup?.inline_keyboard ?? [];
    const button = rows.flat().find((b) => b.callback_data === cb.data);
    const text = button?.text.trim();
    return text ? text : null;
}
