import "server-only";

import type { ModuleManifest } from "@/server/core/registry";

import { PERMISSION } from "./api";
import { CODE_PERMISSION, FABLE_PERMISSION, WEB_PERMISSION } from "./access";
import { FILES_PERMISSION } from "./files";
import { KEY_PERMISSION } from "./key";
import { commands } from "./cli";
import { status } from "./service";
import { TELEGRAM_ADMIN_PERMISSION, TELEGRAM_PERMISSION } from "./telegram/accounts";

export const manifest: ModuleManifest = {
    name: "assistant",
    title: "AI yordamchi",
    depends: ["base"],
    tables: ["assistant_chats", "assistant_messages", "assistant_files", "assistant_memories", "assistant_company_memory", "assistant_telegram", "assistant_telegram_bot", "assistant_telegram_alerts", "assistant_telegram_contacts"],
    router: "/api/assistant",
    status: (db) => status(db),
    cli: commands,
    permissions: [
        [PERMISSION, "AI yordamchi: hub ma'lumotiga savol berish (Claude API, pullik)"],
        [KEY_PERMISSION, "AI kalitini ilovadan kiritish va o'zgartirish (sozlamalar)"],
        [FILES_PERMISSION, "AI savoliga fayl va rasm biriktirish (mazmuni niqoblanmay Anthropic'ka ketadi)"],
        [FABLE_PERMISSION, "AI'da Claude Fable modelini tanlash (Sonnet 5.5 dan bir necha baravar qimmat)"],
        [WEB_PERMISSION, "AI savolida veb qidiruv (so'rov tashqi qidiruv tizimiga ketadi)"],
        [CODE_PERMISSION, "AI'da kod bajarish va Excel, Word, PowerPoint, PDF fayl yasash (Anthropic sandbox'i, ADR 0026)"],
        [TELEGRAM_PERMISSION, "AI yordamchiga Telegram'dan savol berish (javob Telegram serverlari orqali o'tadi, ADR 0020)"],
        [TELEGRAM_ADMIN_PERMISSION, "Telegram botini boshqarish: bot holati, kim ulangan, Telegram ruxsatini berish va uzish"],
    ],
};

export * as schema from "./schema";
export { canAttach, serveDocument, serveFile, uploadFile } from "./filesApi";
export { allowed, chat, chats, deleteChat, stopAnswer, updateChat, updateChatSchema, deps, feedback, info, PERMISSION, startAnswer, startAsk, type ChatItem, type ChatMessage, type Info } from "./api";
export { canManageKey, keyDeps, keyInfo, KEY_PATTERN, KEY_PERMISSION, removeKey, saveKey, testKey, type KeyInfo, type KeyTest } from "./key";
export { AssistantError, type Asked } from "./service";
export { clearMemories, COMPANY_MAX, companyMemory, dropMemory, memories, MEMORY_MAX, setCompanyMemory, type MemoryRow } from "./memory";
export { badAnswers, evalDraft, weeklyUsage, type BadAnswer, type WeekUsage } from "./usage";
export type { PageInfo, StepRecord } from "./schema";
export type { AnswerStatus } from "./loop";
export { isHubLink, LINKS } from "./links";
export { botStatus, type BotStatus } from "./telegram/status";
export { adminDismissContact, adminLink, adminRevoke, adminSettings, adminUnlink, canAdminTelegram, setTelegramAllowed, telegramAdmin, type AdminPatch, type TelegramAdmin, type TelegramUser } from "./telegram/admin";
export { canUseTelegram, telegramDeps, telegramInfo, telegramLink, telegramSetAlerts, telegramSetDigest, telegramUnlink, type TelegramInfo, type TelegramLinkUrl } from "./telegram/web";
