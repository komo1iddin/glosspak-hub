import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const now = sql`(CURRENT_TIMESTAMP)`;

export const users = sqliteTable(
    "users",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        username: text("username", { length: 64 }).notNull(),
        passwordHash: text("password_hash", { length: 255 }).notNull(),
        isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
        createdAt: text("created_at").notNull().default(now),
        lastLoginAt: text("last_login_at"),
        locale: text("locale", { length: 8 }).notNull().default("uz-Cyrl"),
        homeLayout: text("home_layout"),
        displayName: text("display_name", { length: 80 }),
        totpSecret: text("totp_secret", { length: 200 }),
        totpLastStep: integer("totp_last_step"),
        employeeKey: text("employee_key", { length: 36 }).notNull().default(""),
        ownCustomers: integer("own_customers", { mode: "boolean" }).notNull().default(false),
    },
    (t) => [uniqueIndex("ix_users_username").on(t.username)],
);

export const userGrants = sqliteTable(
    "user_grants",
    {
        userId: integer("user_id")
            .notNull()
            .references(() => users.id),
        permission: text("permission", { length: 64 }).notNull(),
        grantedAt: text("granted_at").notNull().default(now),
    },
    (t) => [primaryKey({ columns: [t.userId, t.permission] })],
);

export const reconciliations = sqliteTable(
    "reconciliations",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        runAt: text("run_at").notNull(),
        control: text("control", { length: 32 }).notNull(),
        period: text("period", { length: 32 }).notNull(),
        hub: real("hub").notNull(),
        onec: real("onec").notNull(),
        diff: real("diff").notNull(),
        ok: integer("ok").notNull(),
        reloaded: integer("reloaded").notNull().default(0),
        note: text("note").notNull().default(""),
    },
    (t) => [index("reconciliations_run_at").on(t.runAt)],
);

export const syncLog = sqliteTable("sync_log", {
    id: integer("id").primaryKey({ autoIncrement: true }),
    startedAt: text("started_at").notNull().default(now),
    finishedAt: text("finished_at"),
    source: text("source", { length: 32 }).notNull(),
    status: text("status", { length: 16 }).notNull().default("running"),
    stats: text("stats", { mode: "json" }).notNull().default(sql`'{}'`),
    error: text("error").notNull().default(""),
});

export const syncRequests = sqliteTable(
    "sync_requests",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        requestedAt: text("requested_at").notNull().default(now),
        requestedBy: text("requested_by", { length: 64 }).notNull().default(""),
        trigger: text("trigger", { length: 16 }).notNull(),
        status: text("status", { length: 16 }).notNull().default("pending"),
        startedAt: text("started_at"),
        finishedAt: text("finished_at"),
        error: text("error").notNull().default(""),
        lines: text("lines", { mode: "json" }).notNull().default(sql`'[]'`),
    },
    (t) => [index("ix_sync_requests_status").on(t.status)],
);

export const loginFailures = sqliteTable(
    "login_failures",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        key: text("key", { length: 200 }).notNull(),
        at: integer("at").notNull(),
    },
    (t) => [index("ix_login_failures_at").on(t.at)],
);

export const reminders = sqliteTable(
    "reminders",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        userId: integer("user_id").notNull().references(() => users.id),
        text: text("text", { length: 300 }).notNull(),
        due: text("due").notNull(),
        source: text("source", { length: 16 }).notNull().default("manual"),
        createdAt: text("created_at").notNull().default(now),
        doneAt: text("done_at"),
    },
    (t) => [index("ix_reminders_user_due").on(t.userId, t.due)],
);

export const hubAudit = sqliteTable(
    "hub_audit",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        userId: integer("user_id").references(() => users.id),
        at: text("at").notNull().default(now),
        action: text("action", { length: 48 }).notNull(),
        detail: text("detail", { length: 500 }).notNull().default(""),
    },
    (t) => [index("ix_hub_audit_user_id").on(t.userId), index("ix_hub_audit_at").on(t.at)],
);

export const agentRuns = sqliteTable(
    "agent_runs",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        agent: text("agent", { length: 64 }).notNull(),
        trigger: text("trigger", { length: 16 }).notNull(),
        requestedBy: text("requested_by", { length: 64 }).notNull().default(""),
        startedAt: text("started_at").notNull(),
        finishedAt: text("finished_at"),
        status: text("status", { length: 16 }).notNull(),
        reason: text("reason", { length: 64 }).notNull().default(""),
        input: text("input", { mode: "json" }),
        findings: text("findings", { mode: "json" }),
        refKind: text("ref_kind", { length: 32 }),
        refId: integer("ref_id"),
        brief: text("brief", { mode: "json" }),
        briefStatus: text("brief_status", { length: 64 }).notNull().default(""),
        model: text("model", { length: 64 }).notNull().default(""),
        promptHash: text("prompt_hash", { length: 16 }).notNull().default(""),
        costUsd: real("cost_usd").notNull().default(0),
        error: text("error").notNull().default(""),
    },
    (t) => [index("ix_agent_runs_agent").on(t.agent, t.startedAt)],
);

export const agentStarterPicks = sqliteTable(
    "agent_starter_picks",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        agent: text("agent", { length: 64 }).notNull(),
        starter: text("starter", { length: 128 }).notNull(),
        userId: integer("user_id").references(() => users.id),
        pickedAt: text("picked_at").notNull(),
    },
    (t) => [index("ix_agent_starter_picks_agent").on(t.agent, t.pickedAt)],
);

export const agentBriefFeedback = sqliteTable(
    "agent_brief_feedback",
    {
        runId: integer("run_id")
            .notNull()
            .references(() => agentRuns.id),
        userId: integer("user_id")
            .notNull()
            .references(() => users.id),
        rating: text("rating", { length: 8 }),
        reasons: text("reasons", { mode: "json" }),
        comment: text("comment").notNull().default(""),
        at: text("at").notNull(),
    },
    (t) => [primaryKey({ columns: [t.runId, t.userId] })],
);

export const syncLock = sqliteTable("sync_lock", {
    name: text("name", { length: 32 }).primaryKey(),
    owner: text("owner", { length: 128 }).notNull(),
    requestId: integer("request_id"),
    acquiredAt: text("acquired_at").notNull(),
    heartbeatAt: text("heartbeat_at").notNull(),
});

export const usageEvents = sqliteTable(
    "usage_events",
    {
        userId: integer("user_id")
            .notNull()
            .references(() => users.id),
        day: text("day", { length: 10 }).notNull(),
        kind: text("kind", { length: 16 }).notNull(),
        target: text("target", { length: 128 }).notNull(),
        count: integer("count").notNull().default(1),
        lastAt: text("last_at").notNull(),
    },
    (t) => [primaryKey({ columns: [t.userId, t.day, t.kind, t.target] })],
);
