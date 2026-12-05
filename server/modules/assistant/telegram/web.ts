import "server-only";

import type { Session } from "@/server/core/auth";
import { nowLocal } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { ForbiddenError, HubError } from "@/server/core/errors";
import type { Settings } from "@/server/core/settings";

import { deps, PERMISSION } from "../api";
import { CODE_TTL_MS, linkOfUser, newLinkCode, TELEGRAM_PERMISSION, unlink } from "./accounts";
import { BotApi, type Bot } from "./botApi";
import { alertKindsOf, availableKinds, currentEvents, setAlertKinds } from "./alerts";
import { DIGEST_HOURS, digestHourOf, digestMinuteOf, isDigestMinute, setDigestHour } from "./digest";

export type TelegramInfo = {
    configured: boolean;
    linked: boolean;
    linkedAt: string | null;
    digestHour: number | null;
    digestMinute: number;
    alerts: { kind: string; enabled: boolean }[];
};

export type TelegramLinkUrl = { url: string; expiresAt: string };

export const telegramDeps = { bot: (token: string): Bot => new BotApi(token) };

const botNames = new Map<string, string>();

export const canUseTelegram = (s: Session): boolean => s.grants.includes(PERMISSION) && s.grants.includes(TELEGRAM_PERMISSION);

function need(s: Session): void {
    if (!canUseTelegram(s)) throw new ForbiddenError("Telegram'dagi AI yordamchiga ruxsat yo'q");
}

export async function telegramInfo(db: Db, settings: Settings, s: Session, userId: number): Promise<TelegramInfo> {
    need(s);
    const link = linkOfUser(db, userId);
    const linked = Boolean(link?.tgUserId);
    const on = new Set(linked ? alertKindsOf(db, userId) : []);
    const alerts = linked ? availableKinds(await deps.modules(), new Set(s.grants)).map((kind) => ({ kind, enabled: on.has(kind) })) : [];
    return { configured: Boolean(settings.telegramAssistantToken), linked, linkedAt: linked ? link!.linkedAt : null, digestHour: linked ? digestHourOf(db, userId) : null, digestMinute: linked ? digestMinuteOf(db, userId) : 0, alerts };
}

export async function telegramLink(db: Db, settings: Settings, s: Session, userId: number, now = new Date()): Promise<TelegramLinkUrl> {
    need(s);
    return createLink(db, settings, userId, now);
}

export async function createLink(db: Db, settings: Settings, userId: number, now = new Date()): Promise<TelegramLinkUrl> {
    const token = settings.telegramAssistantToken;
    if (!token) throw new HubError("TELEGRAM_ASSISTANT_TOKEN yo'q", "telegram_not_configured");
    let name = botNames.get(token);
    if (!name) {
        try {
            name = (await telegramDeps.bot(token).getMe()).username ?? "";
        } catch {
            throw new HubError("Telegram'ga ulanib bo'lmadi", "telegram_unreachable");
        }
        if (!name) throw new HubError("Bot nomi topilmadi", "telegram_unreachable");
        botNames.set(token, name);
    }
    const code = newLinkCode(db, userId, now);
    return { url: `https://t.me/${name}?start=${code}`, expiresAt: nowLocal(new Date(now.getTime() + CODE_TTL_MS)) };
}

export function telegramUnlink(db: Db, s: Session, userId: number): void {
    need(s);
    unlink(db, userId);
}

export function telegramSetDigest(db: Db, s: Session, userId: number, hour: number | null, minute = 0): void {
    need(s);
    if (hour !== null && !DIGEST_HOURS.includes(hour)) throw new HubError("Soat 0-23 bo'lishi kerak", "bad_request");
    if (!isDigestMinute(minute)) throw new HubError("Daqiqa 0-59 bo'lishi kerak", "bad_request");
    if (!linkOfUser(db, userId)?.tgUserId) throw new HubError("Telegram ulanmagan", "telegram_not_linked");
    setDigestHour(db, userId, hour, minute);
}

export async function telegramSetAlerts(db: Db, s: Session, userId: number, kinds: string[]): Promise<void> {
    need(s);
    if (!linkOfUser(db, userId)?.tgUserId) throw new HubError("Telegram ulanmagan", "telegram_not_linked");
    const modules = await deps.modules();
    const allowed = new Set(availableKinds(modules, new Set(s.grants)));
    if (kinds.some((k) => !allowed.has(k))) throw new HubError("Noma'lum ogohlantirish turi", "bad_request");
    setAlertKinds(db, userId, kinds, currentEvents(db, modules, s), new Date());
}
