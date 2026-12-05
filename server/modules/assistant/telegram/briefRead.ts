import "server-only";

import type { Db } from "@/server/core/db";
import { translator } from "@/server/core/i18n";
import { recordUsage } from "@/server/core/usage";

import { linkByTelegram, sessionOf } from "./accounts";
import type { Bot, Keyboard, TgCallback } from "./botApi";

export const BRIEF_READ = "brief:read";

export const isBriefRead = (data: string | undefined): boolean => data === BRIEF_READ;

export function briefReadKeyboard(locale: "uz-Cyrl" | "ru"): Keyboard {
    return [[{ text: translator(locale)("modules.assistant.telegram.digest.read"), data: BRIEF_READ }]];
}

export async function markBriefRead(db: Db, bot: Bot, cb: TgCallback, now = new Date()): Promise<void> {
    const link = linkByTelegram(db, cb.from.id);
    const session = link ? sessionOf(db, link.userId) : null;
    if (link && session) recordUsage(db, link.userId, "brief_read", "telegram", now);
    await bot.answerCallbackQuery(cb.id, session ? translator(session.locale)("modules.assistant.telegram.digest.readDone") : undefined).catch(() => {});
}
