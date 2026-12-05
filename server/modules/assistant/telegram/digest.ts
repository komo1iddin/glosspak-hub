import "server-only";

import type { Locale, Session } from "@/server/core/auth";
import { today as todayLocal } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { latestBrief } from "@/server/core/agents";
import { nowLocal } from "@/server/core/dates";
import { briefSections } from "@/server/core/digest";
import { dmy } from "@/server/core/format";
import { translator } from "@/server/core/i18n";
import type { ModuleManifest } from "@/server/core/registry";
import { exec, rows } from "@/server/core/sql";
import { defaultKeys } from "@/server/modules/base";

import { deps, PERMISSION } from "../api";
import { linkOfUser, sessionOf, setChat, TELEGRAM_PERMISSION, type TelegramLink } from "./accounts";
import { retryableSend, type Bot } from "./botApi";
import { briefReadKeyboard } from "./briefRead";

export { isBriefRead, markBriefRead } from "./briefRead";
import { toTelegram } from "./format";

export const DIGEST_HOURS = Array.from({ length: 24 }, (_v, h) => h);

export function digestHourOf(db: Db, userId: number): number | null {
    return rows<{ h: number | null }>(db, "SELECT digest_hour AS h FROM assistant_telegram WHERE user_id = :u", { u: userId })[0]?.h ?? null;
}

export function digestMinuteOf(db: Db, userId: number): number {
    return rows<{ m: number }>(db, "SELECT digest_minute AS m FROM assistant_telegram WHERE user_id = :u", { u: userId })[0]?.m ?? 0;
}

export const isDigestMinute = (m: number) => Number.isInteger(m) && m >= 0 && m <= 59;

export function setDigestHour(db: Db, userId: number, hour: number | null, minute = 0): void {
    exec(db, "UPDATE assistant_telegram SET digest_hour = :h, digest_minute = :m WHERE user_id = :u", { h: hour, m: hour === null ? 0 : minute, u: userId });
}

export function claimDueDigests(db: Db, now = new Date()): { userId: number; tgUserId: number }[] {
    const day = todayLocal(now);
    const due = rows<{ user_id: number; tg_user_id: number }>(
        db,
        `SELECT user_id, tg_user_id FROM assistant_telegram WHERE tg_user_id IS NOT NULL AND digest_hour IS NOT NULL
         AND digest_hour * 60 + digest_minute <= :m AND (digest_sent_on IS NULL OR digest_sent_on < :d)`,
        { m: now.getHours() * 60 + now.getMinutes(), d: day },
    );
    for (const r of due) exec(db, "UPDATE assistant_telegram SET digest_sent_on = :d WHERE user_id = :u", { d: day, u: r.user_id });
    return due.map((r) => ({ userId: r.user_id, tgUserId: r.tg_user_id }));
}

export async function digestText(db: Db, modules: readonly ModuleManifest[], session: Session, now = new Date()): Promise<string | null> {
    const asOf = todayLocal(now);
    const locale: Locale = session.locale;
    const sections = await briefSections(modules, { db, asOf, locale, orgs: defaultKeys(db), perms: new Set(session.grants), scope: session.scope });
    if (!sections.length) return null;
    const t = translator(locale);
    return [`**${t("modules.assistant.telegram.digest.title", { date: dmy(asOf) })}**`, ...sections.map((lines) => lines.join("\n"))].join("\n\n");
}

export function digestTitle(locale: Locale, now = new Date()): string {
    return translator(locale)("modules.assistant.telegram.digest.chatTitle", { date: dmy(todayLocal(now)).slice(0, 5) });
}

const HOME_BRIEF_AGENT = "home_brief";

export function storedDigestComment(db: Db, userId: number, locale: Locale, now = new Date()): { chatId: number; text: string } | null {
    const day = todayLocal(now);
    const brief = latestBrief(db, HOME_BRIEF_AGENT, day);
    const text = brief?.summary[locale]?.trim();
    if (!brief || !text || brief.at.slice(0, 10) !== day) return null;
    const at = nowLocal(now);
    const chatId = Number(exec(db, "INSERT INTO assistant_chats (user_id, title, created_at, updated_at) VALUES (:u, :t, :n, :n)", { u: userId, t: digestTitle(locale, now), n: at }).lastInsertRowid);
    exec(db, "INSERT INTO assistant_messages (chat_id, role, text, created_at, source) VALUES (:c, 'user', :t, :n, 'digest')", { c: chatId, t: digestTitle(locale, now), n: at });
    exec(db, "INSERT INTO assistant_messages (chat_id, role, text, created_at, model) VALUES (:c, 'assistant', :t, :n, :m)", { c: chatId, t: text, n: at, m: HOME_BRIEF_AGENT });
    setChat(db, userId, chatId);
    return { chatId, text };
}

export function digestQuestion(facts: string): string {
    return [
        "Morning summary. The hub has already sent the reader these figures, computed by code:",
        facts,
        "Add 2-3 short sentences: what stands out today and what deserves attention. Do not repeat the list. " +
            "Check the data with tools only if a figure needs a reason.",
    ].join("\n\n");
}

export async function pushDigests(
    db: Db,
    bot: Bot,
    o: { busy: (tgUserId: number) => boolean; comment: (tgUserId: number, question: string, link: TelegramLink, session: Session, shownAs: string) => Promise<void>; log: (line: string) => void },
    now = new Date(),
): Promise<void> {
    for (const due of claimDueDigests(db, now)) {
        const link = linkOfUser(db, due.userId);
        const session = sessionOf(db, due.userId);
        if (!link || !session || !session.grants.includes(PERMISSION) || !session.grants.includes(TELEGRAM_PERMISSION)) continue;
        let delivered = false;
        try {
            const facts = await digestText(db, await deps.modules(), session, now);
            if (!facts) continue;
            const parts = toTelegram(facts);
            for (const [i, html] of parts.entries()) await bot.sendMessage(due.tgUserId, html, true, i === parts.length - 1 ? briefReadKeyboard(session.locale) : undefined);
            delivered = true;
            if (o.busy(due.tgUserId)) continue;
            const stored = session.scope === null ? storedDigestComment(db, due.userId, session.locale, now) : null;
            if (stored) {
                for (const html of toTelegram(stored.text)) await bot.sendMessage(due.tgUserId, html, true);
                continue;
            }
            if (!deps.apiKey()) continue;
            setChat(db, due.userId, null);
            await o.comment(due.tgUserId, digestQuestion(facts), { ...link, chatId: null }, session, digestTitle(session.locale, now));
        } catch (exc) {
            if (!delivered && retryableSend(exc)) exec(db, "UPDATE assistant_telegram SET digest_sent_on = NULL WHERE user_id = :u", { u: due.userId });
            o.log(`telegram: ${session.login} uchun xulosa yuborilmadi: ${exc instanceof Error ? exc.message : String(exc)}`);
        }
    }
}

