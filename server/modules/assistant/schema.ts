import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import { users } from "../../core/db/schema";

const now = sql`(CURRENT_TIMESTAMP)`;

export const assistantChats = sqliteTable(
    "assistant_chats",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        userId: integer("user_id").references(() => users.id),
        title: text("title", { length: 200 }).notNull().default(""),
        createdAt: text("created_at").notNull().default(now),
        updatedAt: text("updated_at").notNull().default(now),
        deletedAt: text("deleted_at"),
        agent: text("agent", { length: 64 }),
        pinnedAt: text("pinned_at"),
    },
    (t) => [index("ix_assistant_chats_user_id").on(t.userId)],
);

export const assistantFiles = sqliteTable(
    "assistant_files",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        userId: integer("user_id").references(() => users.id),
        messageId: integer("message_id"),
        name: text("name", { length: 255 }).notNull(),
        type: text("type", { length: 128 }).notNull().default(""),
        size: integer("size").notNull().default(0),
        kind: text("kind", { length: 16 }).notNull(),
        path: text("path", { length: 512 }).notNull(),
        text: text("text"),
        fileId: text("file_id", { length: 128 }),
        createdAt: text("created_at").notNull().default(now),
        deletedAt: text("deleted_at"),
    },
    (t) => [index("ix_assistant_files_message_id").on(t.messageId), index("ix_assistant_files_user_id").on(t.userId)],
);

export const assistantMessages = sqliteTable(
    "assistant_messages",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        chatId: integer("chat_id")
            .notNull()
            .references(() => assistantChats.id),
        role: text("role", { length: 16 }).notNull(),
        text: text("text").notNull().default(""),
        steps: text("steps", { mode: "json" }).$type<StepRecord[]>().notNull().default(sql`'[]'`),
        status: text("status", { length: 16 }).notNull().default("ok"),
        model: text("model", { length: 64 }).notNull().default(""),
        inputTokens: integer("input_tokens").notNull().default(0),
        cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
        cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
        outputTokens: integer("output_tokens").notNull().default(0),
        costUsd: real("cost_usd").notNull().default(0),
        durationMs: integer("duration_ms").notNull().default(0),
        createdAt: text("created_at").notNull().default(now),
        feedback: text("feedback", { length: 8 }),
        supersededAt: text("superseded_at"),
        state: text("state", { mode: "json" }).$type<AssistantState>(),
        page: text("page", { mode: "json" }).$type<StoredPage>(),
        source: text("source", { length: 16 }),
        unverified: text("unverified", { mode: "json" }).$type<string[]>(),
    },
    (t) => [index("ix_assistant_messages_chat_id").on(t.chatId), index("ix_assistant_messages_created_at").on(t.createdAt)],
);

export const assistantTelegram = sqliteTable(
    "assistant_telegram",
    {
        userId: integer("user_id")
            .primaryKey()
            .references(() => users.id),
        tgUserId: integer("tg_user_id"),
        linkCode: text("link_code", { length: 64 }),
        codeExpiresAt: text("code_expires_at"),
        chatId: integer("chat_id").references(() => assistantChats.id),
        linkedAt: text("linked_at"),
        digestHour: integer("digest_hour"),
        digestMinute: integer("digest_minute").notNull().default(0),
        digestSentOn: text("digest_sent_on"),
        alertKinds: text("alert_kinds", { mode: "json" }).$type<string[]>(),
        tgUsername: text("tg_username"),
        tgName: text("tg_name"),
        voiceOff: integer("voice_off").notNull().default(0),
    },
    (t) => [uniqueIndex("ix_assistant_telegram_tg_user_id").on(t.tgUserId), uniqueIndex("ix_assistant_telegram_link_code").on(t.linkCode)],
);

export const assistantTelegramContacts = sqliteTable("assistant_telegram_contacts", {
    tgUserId: integer("tg_user_id").primaryKey(),
    username: text("username"),
    name: text("name"),
    reason: text("reason", { length: 16 }).notNull(),
    attempts: integer("attempts").notNull().default(1),
    firstSeenAt: text("first_seen_at").notNull().default(now),
    lastSeenAt: text("last_seen_at").notNull().default(now),
});

export const assistantMemories = sqliteTable(
    "assistant_memories",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        userId: integer("user_id").notNull().references(() => users.id),
        text: text("text", { length: 300 }).notNull(),
        createdAt: text("created_at").notNull().default(now),
    },
    (t) => [index("ix_assistant_memories_user_id").on(t.userId)],
);

export const assistantCompanyMemory = sqliteTable("assistant_company_memory", {
    id: integer("id").primaryKey(),
    text: text("text").notNull().default(""),
    updatedAt: text("updated_at").notNull().default(now),
    updatedBy: integer("updated_by").references(() => users.id),
});

export const assistantTelegramBot = sqliteTable("assistant_telegram_bot", {
    id: integer("id").primaryKey(),
    username: text("username", { length: 64 }),
    startedAt: text("started_at"),
    heartbeatAt: text("heartbeat_at"),
    lastMessageAt: text("last_message_at"),
});

export const assistantTelegramAlerts = sqliteTable(
    "assistant_telegram_alerts",
    {
        userId: integer("user_id")
            .notNull()
            .references(() => users.id),
        eventKey: text("event_key", { length: 200 }).notNull(),
        seenAt: text("seen_at").notNull().default(now),
    },
    (t) => [primaryKey({ columns: [t.userId, t.eventKey] })],
);

export type StepRecord = { tool: string; input: Record<string, unknown>; rows: number | null; error: string; ms: number };

export type QuestionOption = { label: string; description: string };
export type Question = { id: string; header: string; question: string; multi: boolean; options: QuestionOption[] };
export type QuestionAnswer = { selected: string[]; other?: string };
export type AskedRound = { questions: Question[]; answers: Record<string, QuestionAnswer> | null };
export type PendingAsk = { messages: unknown[]; results: unknown[]; toolUseId: string; round: number;   effort?: string; web?: boolean;   code?: boolean; container?: { id: string; expiresAt: string | null } | null };
export type AssistantState = { pending: PendingAsk | null; asked: AskedRound[] };

export type PageFigure = { label: string; value: string | number; unit?: string; period?: string;   note?: string };
export type PageInfo = { route: string; title: string; filters: Record<string, string>; figures?: PageFigure[] };
export type SelectionKind = "text" | "kpi" | "row" | "point" | "section";
export type Selection = { kind: SelectionKind; label?: string; text?: string; payload?: Record<string, string | number | boolean | null> };
export type StoredPage = { page?: PageInfo; selection?: Selection };
