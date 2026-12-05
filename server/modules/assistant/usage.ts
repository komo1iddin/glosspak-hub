import "server-only";

import { nowLocal } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { one, rows } from "@/server/core/sql";

export const ASK_SOURCES = ["panel", "page", "home", "command", "why", "agent", "telegram", "digest", "cli"] as const;
export type AskSource = (typeof ASK_SOURCES)[number];

const pad = (n: number) => String(n).padStart(2, "0");
const monthStart = (now: Date) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01 00:00:00`;
const dayStart = (now: Date) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} 00:00:00`;

export function monthCost(db: Db, now: Date): number {
    return Number(
        one<number>(
            db,
            `SELECT (SELECT COALESCE(SUM(cost_usd), 0.0) FROM assistant_messages WHERE created_at >= :start)
                  + (SELECT COALESCE(SUM(cost_usd), 0.0) FROM agent_runs WHERE started_at >= :start)`,
            { start: monthStart(now) },
        ) ?? 0,
    );
}

export function monthCostParts(db: Db, now: Date): { chat: number; agents: number } {
    const start = monthStart(now);
    return {
        chat: Number(one<number>(db, "SELECT COALESCE(SUM(cost_usd), 0.0) FROM assistant_messages WHERE created_at >= :start", { start }) ?? 0),
        agents: Number(one<number>(db, "SELECT COALESCE(SUM(cost_usd), 0.0) FROM agent_runs WHERE started_at >= :start", { start }) ?? 0),
    };
}

export function questionsToday(db: Db, userId: number, now: Date): number {
    return Number(
        one<number>(
            db,
            `SELECT COUNT(m.id) FROM assistant_messages m JOIN assistant_chats c ON c.id = m.chat_id
             WHERE c.user_id = :u AND m.role = 'user' AND m.created_at >= :start AND (m.source IS NULL OR m.source <> 'digest')`,
            { u: userId, start: dayStart(now) },
        ) ?? 0,
    );
}

export function status(db: Db, now: Date = new Date()): Record<string, unknown> {
    const asked = one<number>(db, "SELECT COUNT(id) FROM assistant_messages WHERE role = 'user' AND created_at >= :start", { start: monthStart(now) }) ?? 0;
    const parts = monthCostParts(db, now);
    const r2 = (n: number) => Math.round(n * 100) / 100;
    return { assistantMonthQuestions: asked, assistantMonthUsd: r2(parts.chat + parts.agents), assistantMonthChatUsd: r2(parts.chat), assistantMonthAgentsUsd: r2(parts.agents) };
}

export type BadAnswer = {
    messageId: number;
    chatId: number;
    askedAt: string;
    user: string;
    question: string;
    answer: string;
    source: string | null;
    model: string;
};

export function badAnswers(db: Db, opts: { now?: Date; days?: number; limit?: number } = {}): BadAnswer[] {
    const now = opts.now ?? new Date();
    const since = nowLocal(new Date(now.getTime() - (opts.days ?? 30) * 86_400_000));
    return rows<{ id: number; chat_id: number; created_at: string; username: string | null; question: string | null; answer: string; source: string | null; model: string | null }>(
        db,
        `SELECT a.id, a.chat_id, a.created_at, u.username, a.text AS answer, a.model,
                (SELECT q.text FROM assistant_messages q WHERE q.chat_id = a.chat_id AND q.role = 'user' AND q.id < a.id ORDER BY q.id DESC LIMIT 1) AS question,
                (SELECT q.source FROM assistant_messages q WHERE q.chat_id = a.chat_id AND q.role = 'user' AND q.id < a.id ORDER BY q.id DESC LIMIT 1) AS source
           FROM assistant_messages a
           JOIN assistant_chats c ON c.id = a.chat_id
           LEFT JOIN users u ON u.id = c.user_id
          WHERE a.role = 'assistant' AND a.feedback = 'down' AND a.created_at >= :since
          ORDER BY a.id DESC LIMIT :n`,
        { since, n: opts.limit ?? 100 },
    ).map((r) => ({
        messageId: r.id, chatId: r.chat_id, askedAt: r.created_at, user: r.username ?? "", question: r.question ?? "", answer: r.answer, source: r.source, model: r.model ?? "",
    }));
}

export function evalDraft(bad: readonly BadAnswer[]): string {
    const q = (s: string) => JSON.stringify(s.replace(/\s+/g, " ").trim());
    return bad
        .map((b) =>
            [
                `# ${b.askedAt} ${b.user || "-"} (${b.source ?? "?"}), xabar #${b.messageId}`,
                `- question: ${q(b.question)}`,
                "  expect: {}  # TODO: kutilgan natija (raqam, vosita yoki rad etish)",
            ].join("\n"),
        )
        .join("\n\n");
}

export type WeekUsage = {
    week: string;
    activeUsers: number;
    questions: number;
    bySource: Record<string, number>;
    rated: number;
    down: number;
    downShare: number | null;
    costUsd: number;
    costPerUser: number | null;
};

const monday = (d: string) => {
    const [y, m, day] = d.slice(0, 10).split("-").map(Number);
    const dt = new Date(y, m - 1, day);
    dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
    return nowLocal(dt).slice(0, 10);
};

export function weeklyUsage(db: Db, opts: { now?: Date; weeks?: number } = {}): WeekUsage[] {
    const now = opts.now ?? new Date();
    const weeks = opts.weeks ?? 8;
    const first = monday(nowLocal(new Date(now.getTime() - (weeks - 1) * 7 * 86_400_000)));
    const msgs = rows<{ created_at: string; role: string; user_id: number | null; source: string | null; feedback: string | null; cost_usd: number | null }>(
        db,
        `SELECT m.created_at, m.role, c.user_id, m.source, m.feedback, m.cost_usd
           FROM assistant_messages m JOIN assistant_chats c ON c.id = m.chat_id
          WHERE m.created_at >= :start`,
        { start: `${first} 00:00:00` },
    );
    const agentCost = rows<{ started_at: string; cost_usd: number | null }>(db, "SELECT started_at, cost_usd FROM agent_runs WHERE started_at >= :start", { start: `${first} 00:00:00` });
    const out = new Map<string, WeekUsage & { users: Set<number> }>();
    const slot = (at: string) => {
        const w = monday(at);
        let s = out.get(w);
        if (!s) {
            s = { week: w, activeUsers: 0, questions: 0, bySource: {}, rated: 0, down: 0, downShare: null, costUsd: 0, costPerUser: null, users: new Set() };
            out.set(w, s);
        }
        return s;
    };
    for (let i = 0; i < weeks; i++) {
        const d = new Date(now.getTime() - i * 7 * 86_400_000);
        slot(nowLocal(d));
    }
    for (const m of msgs) {
        const s = slot(m.created_at);
        s.costUsd += Number(m.cost_usd ?? 0);
        if (m.role === "user") {
            s.questions++;
            const src = m.source ?? "unknown";
            s.bySource[src] = (s.bySource[src] ?? 0) + 1;
            if (m.user_id !== null) s.users.add(m.user_id);
        } else if (m.feedback === "up" || m.feedback === "down") {
            s.rated++;
            if (m.feedback === "down") s.down++;
        }
    }
    for (const r of agentCost) slot(r.started_at).costUsd += Number(r.cost_usd ?? 0);
    return [...out.values()]
        .filter((s) => s.week >= first)
        .sort((a, b) => a.week.localeCompare(b.week))
        .map(({ users, ...s }) => ({
            ...s,
            activeUsers: users.size,
            downShare: s.rated ? s.down / s.rated : null,
            costUsd: Math.round(s.costUsd * 10_000) / 10_000,
            costPerUser: users.size ? Math.round((s.costUsd / users.size) * 10_000) / 10_000 : null,
        }));
}
