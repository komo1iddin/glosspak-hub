import "server-only";

import { grants, listUsers, setGrant, userById, type Session } from "@/server/core/auth";
import type { Db } from "@/server/core/db";
import { ForbiddenError, HubError } from "@/server/core/errors";
import { knownPermissions } from "@/server/core/registry";
import type { Settings } from "@/server/core/settings";

import { deps, PERMISSION } from "../api";
import { contacts, forgetContact, linkOfUser, pendingUntil, revokeCode, sessionOf, setVoiceOff, TELEGRAM_ADMIN_PERMISSION, TELEGRAM_PERMISSION, unlink, type TelegramContact } from "./accounts";
import { alertKindsOf, availableKinds, currentEvents, setAlertKinds } from "./alerts";
import { DIGEST_HOURS, digestHourOf, digestMinuteOf, isDigestMinute, setDigestHour } from "./digest";
import { botStatus, type BotStatus } from "./status";
import { createLink, type TelegramLinkUrl } from "./web";

export type TelegramUser = {
    id: number;
    login: string;
    active: boolean;
    assistant: boolean;
    allowed: boolean;
    linked: boolean;
    linkedAt: string | null;
    tg: { id: number; username: string | null; name: string | null } | null;
    pendingUntil: string | null;
    voiceOff: boolean;
    grants: string[];
    digestHour: number | null;
    digestMinute: number;
    alerts: { kind: string; enabled: boolean }[];
};

export type TelegramAdmin = {
    bot: BotStatus & { configured: boolean;   voice: boolean };
    users: TelegramUser[];
    contacts: TelegramContact[];
};

export const canAdminTelegram = (s: Session): boolean => s.grants.includes(TELEGRAM_ADMIN_PERMISSION);

function need(s: Session): void {
    if (!canAdminTelegram(s)) throw new ForbiddenError("Telegram'ni boshqarishga ruxsat yo'q");
}

export async function telegramAdmin(db: Db, settings: Settings, s: Session, now = new Date()): Promise<TelegramAdmin> {
    need(s);
    const modules = await deps.modules();
    const users = listUsers(db).map((u): TelegramUser => {
        const g = grants(db, u.id);
        const link = linkOfUser(db, u.id);
        const linked = Boolean(link?.tgUserId);
        const on = new Set(linked ? alertKindsOf(db, u.id) : []);
        return {
            id: u.id, login: u.username, active: Boolean(u.is_active), assistant: g.includes(PERMISSION), allowed: g.includes(TELEGRAM_PERMISSION),
            linked, linkedAt: linked ? link!.linkedAt : null, grants: g,
            tg: linked ? { id: link!.tgUserId!, username: link!.tgUsername, name: link!.tgName } : null,
            pendingUntil: pendingUntil(db, u.id, now), voiceOff: Boolean(link?.voiceOff),
            digestHour: linked ? digestHourOf(db, u.id) : null,
            digestMinute: linked ? digestMinuteOf(db, u.id) : 0,
            alerts: linked ? availableKinds(modules, new Set(g)).map((kind) => ({ kind, enabled: on.has(kind) })) : [],
        };
    });
    return { bot: { ...botStatus(db, now), configured: Boolean(settings.telegramAssistantToken), voice: Boolean(settings.sttUrl) }, users, contacts: contacts(db) };
}

export async function setTelegramAllowed(db: Db, s: Session, userId: number, allow: boolean): Promise<void> {
    need(s);
    const u = userById(db, userId);
    if (!u) throw new HubError("Foydalanuvchi topilmadi", "user_not_found");
    setGrant(db, u.username, TELEGRAM_PERMISSION, allow, knownPermissions(await deps.modules()));
    if (!allow) unlink(db, userId);
}

export function adminUnlink(db: Db, s: Session, userId: number): void {
    need(s);
    unlink(db, userId);
}

export async function adminLink(db: Db, settings: Settings, s: Session, userId: number, now = new Date()): Promise<TelegramLinkUrl> {
    need(s);
    const target = sessionOf(db, userId);
    if (!target) throw new HubError("Foydalanuvchi topilmadi yoki o'chirilgan", "user_not_found");
    if (!target.grants.includes(PERMISSION) || !target.grants.includes(TELEGRAM_PERMISSION)) throw new HubError("Avval Telegram ruxsatini bering", "user_not_allowed");
    return createLink(db, settings, userId, now);
}

export function adminRevoke(db: Db, s: Session, userId: number): void {
    need(s);
    revokeCode(db, userId);
}

export type AdminPatch = { digestHour?: number | null; digestMinute?: number; alerts?: string[]; voice?: boolean };

export async function adminSettings(db: Db, s: Session, userId: number, patch: AdminPatch): Promise<void> {
    need(s);
    const target = sessionOf(db, userId);
    if (!target) throw new HubError("Foydalanuvchi topilmadi yoki o'chirilgan", "user_not_found");
    if (patch.voice !== undefined) {
        if (!linkOfUser(db, userId)) throw new HubError("Telegram ulanmagan", "telegram_not_linked");
        setVoiceOff(db, userId, !patch.voice);
    }
    if (patch.digestHour !== undefined || patch.alerts) {
        if (!linkOfUser(db, userId)?.tgUserId) throw new HubError("Telegram ulanmagan", "telegram_not_linked");
        if (patch.digestHour !== undefined) {
            if (patch.digestHour !== null && !DIGEST_HOURS.includes(patch.digestHour)) throw new HubError("Soat 0-23 bo'lishi kerak", "bad_request");
            if (!isDigestMinute(patch.digestMinute ?? 0)) throw new HubError("Daqiqa 0-59 bo'lishi kerak", "bad_request");
            setDigestHour(db, userId, patch.digestHour, patch.digestMinute ?? 0);
        }
        if (patch.alerts) {
            const modules = await deps.modules();
            const allowed = new Set(availableKinds(modules, new Set(target.grants)));
            if (patch.alerts.some((k) => !allowed.has(k))) throw new HubError("Noma'lum ogohlantirish turi", "bad_request");
            setAlertKinds(db, userId, patch.alerts, currentEvents(db, modules, target), new Date());
        }
    }
}

export function adminDismissContact(db: Db, s: Session, tgUserId: number): void {
    need(s);
    forgetContact(db, tgUserId);
}
