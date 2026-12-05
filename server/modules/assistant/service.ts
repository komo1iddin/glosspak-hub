import "server-only";

import type { AgentKit } from "@/server/core/agentTools";
import type { AgentChatScope } from "@/server/core/agents";
import type { Locale } from "@/server/core/auth";
import { nowLocal } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { costUsd, type Effort, type LLM, type MessageParam } from "@/server/core/llm";
import { ReadOnlyDB } from "@/server/core/readonly";
import { exec, one, rows, type Goods, type Orgs } from "@/server/core/sql";

import { agentLine, agentSystem, scopedKit } from "./agentChat";
import { run, type AnswerStatus, type Emit, type Paused } from "./loop";
import { Masker, MIN_NAME_IN_TEXT, StreamUnmasker } from "./mask";
import { history } from "./history";
import { maskPage, maskSelection, storedPage } from "./pageContext";
import { context, system, type Focus } from "./prompt";
import type { AssistantRules } from "./rules";
import { CODE_NOTE, codeRun } from "./code";
import { memories, memoryLine, memoryScope } from "./memory";
import { documents } from "./documents";
import { attach, blocks, docRefs } from "./files";
import { ASK_SPEC, checkQuestions, MAX_ASK_ROUNDS, questionsForReader } from "./question";
import type { AskedRound, AssistantState, PageInfo, PendingAsk, Question, Selection, StepRecord } from "./schema";
import { build } from "./tools";
import { withActions } from "./actions";
import { hasFiles, verifyAnswer } from "./verify";
import { monthCost, questionsToday, type AskSource } from "./usage";

export { ASK_SOURCES, monthCost, monthCostParts, questionsToday, status, type AskSource } from "./usage";

export { history };

export const TITLE_LEN = 80;

function sourceOf(o: Pick<AskOptions, "source" | "channel" | "agent" | "focus">): AskSource {
    if (o.source) return o.source;
    if (o.channel) return "telegram";
    if (o.agent) return "agent";
    return o.focus?.page ? "panel" : "page";
}

export type AssistantErrorCode = "empty_question" | "limit_budget" | "limit_day" | "chat_not_found" | "question_not_waiting" | "file_type" | "file_size" | "file_unreadable" | "file_count" | "file_not_found";

export class AssistantError extends HubError {
    readonly status: "limit" | "error";

    constructor(message: string, code: AssistantErrorCode, params: Record<string, unknown> = {}) {
        super(message, code, params);
        this.name = "AssistantError";
        this.status = code.startsWith("limit") ? "limit" : "error";
    }
}

export type Asked = {
    chatId: number;
    messageId: number;
    text: string;
    plain: string;
    questions?: Question[];
    status: AnswerStatus;
    model: string;
    costUsd: number;
    steps: StepRecord[];
    errorCode?: string;
    errorMessage?: string;
    unverified?: string[] | null;
};

export function checkLimits(db: Db, rules: AssistantRules, userId: number | null, now: Date): void {
    if (monthCost(db, now) >= rules.monthlyBudgetUsd) {
        throw new AssistantError(`Bu oyning AI byudjeti ($${rules.monthlyBudgetUsd}) tugadi. Keyingi oy yana ishlaydi.`, "limit_budget", { budget: rules.monthlyBudgetUsd });
    }
    if (userId !== null && questionsToday(db, userId, now) >= rules.questionsPerUserDay) {
        throw new AssistantError(`Bugungi savollar chegarasi (${rules.questionsPerUserDay}) tugadi.`, "limit_day", { limit: rules.questionsPerUserDay });
    }
}

export function masker(db: Db, enabled: boolean): Masker {
    const customers = rows<{ key: string; code: string; name: string }>(db, "SELECT key, code, name FROM customers").map((c) => [c.key, c.code, c.name] as const);
    if (!enabled) return new Masker(customers, false);
    const staff = rows<{ name: string }>(db, "SELECT name FROM employees").flatMap((e) => e.name.split(/[^\p{L}]+/u).filter((w) => [...w].length >= MIN_NAME_IN_TEXT));
    return new Masker(customers, true, staff);
}

export type ChatRow = { id: number; user_id: number | null; title: string; deleted_at: string | null };

export function ownChat(db: Db, chatId: number, userId: number | null): ChatRow | null {
    const c = rows<ChatRow>(db, "SELECT id, user_id, title, deleted_at FROM assistant_chats WHERE id = :id", { id: chatId })[0];
    return c && c.user_id === userId && c.deleted_at === null ? c : null;
}

function chatFor(db: Db, chatId: number | null, userId: number | null, title: string, now: string, agent: string | null = null): number {
    if (chatId === null) {
        return Number(exec(db, "INSERT INTO assistant_chats (user_id, title, created_at, updated_at, agent) VALUES (:u, :t, :n, :n, :a)", { u: userId, t: [...title].slice(0, TITLE_LEN).join(""), n: now, a: agent }).lastInsertRowid);
    }
    if (!ownChat(db, chatId, userId)) throw new AssistantError("Suhbat topilmadi", "chat_not_found");
    return chatId;
}

export function forReader(emit: Emit | undefined, mask: Masker): [Emit, () => void] {
    const stream = new StreamUnmasker(mask, true);
    const thinking = new StreamUnmasker(mask);
    const out: Emit = emit ?? (() => {});
    const say: Emit = (kind, data) => {
        if (kind === "text") {
            const text = stream.feed(String(data.text));
            if (text) out("text", { text });
            return;
        }
        if (kind === "thinking") {
            const text = thinking.feed(String(data.text));
            if (text) out("thinking", { text });
            return;
        }
        if (kind === "turn_end") {
            const rest = stream.flush();
            if (rest) out("text", { text: rest });
            const thought = thinking.flush();
            if (thought) out("thinking", { text: thought });
        }
        out(kind, data);
    };
    const flush = () => {
        const thought = thinking.flush();
        if (thought) out("thinking", { text: thought });
        const rest = stream.flush();
        if (rest) out("text", { text: rest });
    };
    return [say, flush];
}

export type AskOptions = {
    dbPath: string;
    rules: AssistantRules;
    kit: AgentKit;
    llm: LLM;
    question: string;
    locale: Locale;
    userId?: number | null;
    chatId?: number | null;
    orgNames?: string[] | null; orgsChosen?: boolean;
    orgs?: Orgs;
    goods?: Goods | null;
    perms?: Iterable<string>; scope?: string | null;
    focus?: { customer?: string | null; product?: string | null; dan?: string | null; gacha?: string | null; page?: PageInfo | null; selection?: Selection | null };
    emit?: Emit;
    now?: Date;
    effort?: Effort;
    web?: boolean;
    code?: boolean;
    fileIds?: number[];
    clarify?: boolean;
    keep?: number | null;
    agent?: AgentChatScope | null;
    source?: AskSource;
    shownAs?: string;
    signal?: AbortSignal; channel?: "telegram" | "telegram_voice";
};

export function supersede(db: Db, chatId: number, keep: number, at: string): void {
    const ids = rows<{ id: number }>(db, "SELECT id FROM assistant_messages WHERE chat_id = :c AND role = 'user' AND superseded_at IS NULL ORDER BY id", { c: chatId }).map((r) => r.id);
    const from = ids[keep];
    if (from === undefined) return;
    exec(db, "UPDATE assistant_messages SET superseded_at = :n WHERE chat_id = :c AND id >= :f AND superseded_at IS NULL", { n: at, c: chatId, f: from });
}

export function setFeedback(db: Db, userId: number, messageId: number, value: "up" | "down" | null): boolean {
    const found = one<number>(
        db,
        "SELECT m.id FROM assistant_messages m JOIN assistant_chats c ON c.id = m.chat_id WHERE m.id = :m AND m.role = 'assistant' AND c.user_id = :u AND c.deleted_at IS NULL",
        { m: messageId, u: userId },
    );
    if (!found) return false;
    exec(db, "UPDATE assistant_messages SET feedback = :v WHERE id = :m", { v: value, m: messageId });
    return true;
}

export async function ask(db: Db, o: AskOptions): Promise<Asked> {
    const question = o.question.trim();
    if (!question) throw new AssistantError("Savol bo'sh", "empty_question");
    const now = o.now ?? new Date();
    const at = nowLocal(now);
    const userId = o.userId ?? null;
    checkLimits(db, o.rules, userId, now);
    const shown = o.shownAs?.trim() || question;
    const chatId = chatFor(db, o.chatId ?? null, userId, shown, at, o.agent?.id ?? null);
    const kit = scopedKit(o.kit, o.agent ?? null);
    if (o.chatId != null && o.keep != null) supersede(db, chatId, o.keep, at);
    const mask = masker(db, o.rules.maskCustomers);
    const goodsText = o.goods ? [o.goods.kategoriya, o.goods.kod].filter(Boolean).join(" / ") : "";
    const focus: Focus = { product: o.focus?.product, dan: o.focus?.dan, gacha: o.focus?.gacha };
    if (o.focus?.page) focus.page = maskPage(o.focus.page, mask);
    if (o.focus?.selection) focus.selection = maskSelection(o.focus.selection, mask);
    if (o.focus?.customer) {
        const key = o.focus.customer;
        const name = one<string>(db, "SELECT name FROM customers WHERE key = :k", { k: key });
        if (name) focus.customer = { key, alias: mask.enabled ? (mask.value(name) as string) : name };
    }
    const sys = agentSystem(system(db, kit, o.rules.prompt), o.agent ?? null);
    const ctxLine = context(db, { today: at.slice(0, 10), orgNames: o.orgNames?.length ? o.orgNames : null, orgsChosen: o.orgsChosen, goods: goodsText, locale: o.locale, focus, channel: o.channel });
    const maskedQ = mask.text(question);
    const pageJson = storedPage(focus.page, focus.selection);
    const fileIds = o.fileIds ?? [];
    const files = blocks(db, fileIds, userId);
    const mem = memoryScope(userId, sourceOf(o));
    const asked = `${ctxLine}${agentLine(o.agent ?? null, mask)}${o.code && !o.channel ? `\n${CODE_NOTE}` : ""}${mem ? memoryLine(memories(db, mem.userId)) : ""}\n\n${maskedQ}`;
    const messages: MessageParam[] = [...history(db, chatId, o.rules.historyMessages, mask.enabled ? undefined : (s) => mask.unmask(s)), { role: "user", content: files.length ? [...files, { type: "text", text: asked }] : asked }];
    const questionId = Number(
        exec(db, "INSERT INTO assistant_messages (chat_id, role, text, created_at, page, source) VALUES (:c, 'user', :t, :n, :p, :s)", {
            c: chatId, t: shown === question ? maskedQ : mask.text(shown), n: at, p: pageJson ? JSON.stringify(pageJson) : null, s: sourceOf(o),
        }).lastInsertRowid,
    );
    attach(db, fileIds, questionId);
    exec(db, "UPDATE assistant_chats SET updated_at = :n WHERE id = :c", { n: at, c: chatId });
    const [say, flush] = forReader(o.emit, mask);
    say("chat", { chatId });
    const ro = new ReadOnlyDB(o.dbPath, kit.views.map((v) => v.name), o.rules.maxRows, o.rules.queryTimeoutS);
    const [tools, fns] = build(kit, ro, { db, orgs: o.orgs ?? null, goods: o.goods ?? null, perms: new Set(o.perms ?? []), scope: o.scope ?? null }, mask, documents(o.dbPath, kit, o.rules, chatId, mask, o.locale), !o.channel, mem);
    const acted = withActions(o.rules.actions, db, o.userId, mask, tools, fns);
    const specs = o.clarify ? [...acted, ASK_SPEC] : acted;
    const started = performance.now();
    const results: string[] = [];
    const ans = await run(o.llm, sys, messages, specs, fns, o.rules.maxSteps, say, {
        results,
        ask: o.clarify ? { check: (input) => checkQuestions(input, mask), left: MAX_ASK_ROUNDS } : undefined,
        effort: o.effort, webSearch: o.web ? { maxUses: o.rules.web.maxUses } : undefined, docs: docRefs(messages), signal: o.signal,
        code: codeRun(o.code && !o.channel, o.dbPath, chatId),
    });
    flush();
    const state = pausedState(ans.paused, [], { effort: o.effort, web: o.web, code: o.code && !o.channel });
    const u = ans.usage;
    const cost = costUsd(ans.model, u);
    const stored = ans.status === "error" ? (ans.errorCode ?? "") : ans.text;
    const unverified = verifyAnswer({ text: ans.text, status: ans.status, steps: ans.steps, results, question: maskedQ, files: hasFiles(messages) });
    const messageId = Number(
        exec(
            db,
            `INSERT INTO assistant_messages (chat_id, role, text, steps, status, model, input_tokens, cache_write_tokens,
                 cache_read_tokens, output_tokens, cost_usd, duration_ms, created_at, state, unverified)
             VALUES (:c, 'assistant', :t, :steps, :status, :model, :i, :cw, :cr, :o, :cost, :ms, :n, :state, :unv)`,
            {
                state: state ? JSON.stringify(state) : null, unv: unverified ? JSON.stringify(unverified) : null,
                c: chatId, t: stored, steps: JSON.stringify(ans.steps), status: ans.status, model: ans.model, i: u.input, cw: u.cacheWrite,
                cr: u.cacheRead, o: u.output, cost, ms: Math.trunc(performance.now() - started),
                n: at,
            },
        ).lastInsertRowid,
    );
    return {
        chatId, messageId, text: mask.unmask(ans.text, true), plain: mask.unmask(ans.text).replace(/\s*<followups>[\s\S]*?(?:<\/followups>|$)/, ""), status: ans.status, model: ans.model, costUsd: cost,
        steps: ans.steps, errorCode: ans.errorCode, errorMessage: ans.errorMessage, unverified,
        ...(ans.paused ? { questions: questionsForReader(ans.paused.questions, mask) } : {}),
    };
}

export function pausedState(paused: Paused | undefined, asked: AskedRound[], settings: { effort?: Effort; web?: boolean; code?: boolean } = {}): AssistantState | null {
    if (!paused && !asked.length) return null;
    const pending: PendingAsk | null = paused ? { messages: paused.messages, results: paused.results, toolUseId: paused.toolUseId, round: paused.round, ...(paused.container ? { container: paused.container } : {}), ...settings } : null;
    return { pending, asked: paused ? [...asked, { questions: paused.questions, answers: null }] : asked };
}
