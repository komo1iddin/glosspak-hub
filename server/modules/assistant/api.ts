import "server-only";

import { z } from "zod";

import { kitFor } from "@/server/core/agentTools";
import type { Session } from "@/server/core/auth";
import { nowLocal } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { ClaudeLLM, type LLM } from "@/server/core/llm";
import { readonlyPath } from "@/server/core/readonly";
import { load, type ModuleManifest } from "@/server/core/registry";
import { loadSettings, type Settings } from "@/server/core/settings";
import { exec, goods, rows } from "@/server/core/sql";
import { ForbiddenError } from "@/server/core/errors";
import { allOrgs, defaultKeys } from "@/server/modules/base";

import { llmSettings, loadRules, type AssistantRules } from "./rules";
import { codeAllowed, modelsFor, webAllowed } from "./access";
import { answerQuestion } from "./answer";
import { dropChatDocuments } from "./documents";
import { ACCEPT, byMessage, dropChatFiles, FILES_PERMISSION, prepare } from "./files";
import { roundsForReader } from "./question";
import { runningChats, stopChat, streamed } from "./stream";
import { scopeFor } from "./agentChat";
import { pageSchema, selectionSchema } from "./pageContext";
import { ask, AssistantError, TITLE_LEN, checkLimits, masker, monthCost, ownChat, questionsToday, setFeedback, type Asked } from "./service";
import type { AskedRound, AssistantState, StepRecord } from "./schema";

export const PERMISSION = "assistant";
export const CHATS_SHOWN = 50;
export const QUESTION_MAX = 2000;

export const deps = {
    apiKey: (): string => loadSettings().anthropicApiKey,
    makeLlm: (rules: AssistantRules, apiKey: string): LLM => new ClaudeLLM(apiKey, llmSettings(rules)),
    rules: (): AssistantRules => loadRules(),
    modules: (): Promise<ModuleManifest[]> => load(),
};

export const allowed = (s: Session): boolean => s.grants.includes(PERMISSION);

export type Info =
    | { allowed: false }
    | { allowed: true; ready: boolean; model: string; models: string[]; suggested: string[]; suggestedIcons: string[]; budgetUsd: number; spentUsd: number; questionsLeft: number; questionsPerDay: number; files: { allowed: boolean; accept: string; max: number; maxMb: number }; web: boolean; code: boolean; effort: string };

export function info(db: Db, session: Session, userId: number, now = new Date()): Info {
    if (!allowed(session)) return { allowed: false };
    const r = deps.rules();
    return {
        allowed: true,
        ready: Boolean(deps.apiKey()),
        model: r.model,
        models: modelsFor(session, r),
        suggested: r.suggested[session.locale] ?? [],
        suggestedIcons: r.suggestedIcons,
        budgetUsd: r.monthlyBudgetUsd,
        spentUsd: Math.round(monthCost(db, now) * 10_000) / 10_000,
        questionsLeft: Math.max(r.questionsPerUserDay - questionsToday(db, userId, now), 0),
        questionsPerDay: r.questionsPerUserDay,
        files: { allowed: session.grants.includes(FILES_PERMISSION), accept: ACCEPT, max: r.files.maxPerMessage, maxMb: r.files.maxMb },
        web: webAllowed(session), code: codeAllowed(session), effort: r.effort,
    };
}

export type ChatItem = { id: number; title: string; updatedAt: string; pinned: boolean };

export function chats(db: Db, userId: number, agent: string | null = null): ChatItem[] {
    return rows<{ id: number; title: string; updated_at: string; pinned_at: string | null }>(
        db,
        "SELECT id, title, updated_at, pinned_at FROM assistant_chats WHERE user_id = :u AND deleted_at IS NULL AND agent IS :a ORDER BY pinned_at IS NULL, updated_at DESC, id DESC LIMIT :n",
        { u: userId, a: agent, n: CHATS_SHOWN },
    ).map((c) => ({ id: c.id, title: c.title, updatedAt: c.updated_at, pinned: c.pinned_at !== null }));
}

export const updateChatSchema = z
    .object({ title: z.string().trim().min(1).max(TITLE_LEN).optional(), pinned: z.boolean().optional() })
    .refine((b) => b.title !== undefined || b.pinned !== undefined);

export function updateChat(db: Db, userId: number, chatId: number, body: z.infer<typeof updateChatSchema>, now = new Date()): boolean {
    if (!ownChat(db, chatId, userId)) return false;
    if (body.title !== undefined) exec(db, "UPDATE assistant_chats SET title = :t WHERE id = :c", { t: body.title, c: chatId });
    if (body.pinned !== undefined) exec(db, "UPDATE assistant_chats SET pinned_at = :p WHERE id = :c", { p: body.pinned ? nowLocal(now) : null, c: chatId });
    return true;
}

export type ChatMessage = {
    id: number;
    role: "user" | "assistant";
    text: string;
    status: string;
    errorCode: string | null;
    steps: StepRecord[];
    costUsd: number;
    model: string;
    createdAt: string;
    feedback: "up" | "down" | null;
    unverified: string[] | null;
    asked?: AskedRound[];
    attachments?: { id: number; name: string; type: string; size: number; url: string }[];
};

export function chat(db: Db, userId: number, chatId: number): { id: number; title: string; running: boolean; messages: ChatMessage[] } | null {
    const c = ownChat(db, chatId, userId);
    if (!c) return null;
    const mask = masker(db, deps.rules().maskCustomers);
    const msgs = rows<{ id: number; role: "user" | "assistant"; text: string; status: string; steps: string; cost_usd: number; model: string; created_at: string; feedback: string | null; state: string | null; unverified: string | null }>(
        db,
        "SELECT id, role, text, status, steps, cost_usd, model, created_at, feedback, state, unverified FROM assistant_messages WHERE chat_id = :c AND superseded_at IS NULL ORDER BY id",
        { c: chatId },
    );
    const files = byMessage(db, msgs.filter((m) => m.role === "user").map((m) => m.id));
    return {
        id: c.id,
        title: c.title,
        running: runningChats.has(c.id),
        messages: msgs.map((m) => {
            const attached = files.get(m.id);
            const failed = m.role === "assistant" && m.status === "error";
            return {
                id: m.id, role: m.role, text: failed ? "" : mask.unmask(m.text, m.role === "assistant"), status: m.status, errorCode: failed ? m.text || null : null,
                steps: JSON.parse(m.steps || "[]") as StepRecord[], costUsd: m.cost_usd, model: m.model, createdAt: m.created_at,
                feedback: m.feedback === "up" || m.feedback === "down" ? m.feedback : null, unverified: m.unverified ? (JSON.parse(m.unverified) as string[]) : null,
                ...(m.state ? { asked: roundsForReader((JSON.parse(m.state) as AssistantState).asked, mask) } : {}),
                ...(attached ? { attachments: attached.map((f) => ({ id: f.id, name: f.name, type: f.type, size: f.size, url: `/api/assistant/files/${f.id}` })) } : {}),
            };
        }),
    };
}

export function deleteChat(db: Db, userId: number, chatId: number, now = new Date(), databasePath?: string): boolean {
    if (!ownChat(db, chatId, userId)) return false;
    exec(db, "UPDATE assistant_chats SET deleted_at = :n WHERE id = :c", { n: nowLocal(now), c: chatId });
    if (databasePath) {
        dropChatDocuments(databasePath, chatId);
        const remote = dropChatFiles(db, databasePath, chatId, nowLocal(now));
        const key = deps.apiKey();
        if (remote.length && key) {
            const llm = deps.makeLlm(deps.rules(), key);
            void Promise.allSettled(remote.map((id) => llm.remove(id)));
        }
    }
    return true;
}

const optStr = z.string().trim().max(200).nullish();
export const askSchema = z.object({
    question: z.string().min(1).max(QUESTION_MAX),
    chatId: z.number().int().nullish(),
    model: z.string().nullish(),
    org: z.array(z.string()).max(50).nullish(),
    tkat: optStr,
    tkod: optStr,
    mijoz: optStr,
    kod: optStr,
    dan: optStr,
    gacha: optStr,
    keep: z.number().int().min(0).max(1000).nullish(),
    files: z.array(z.number().int().positive()).max(20).nullish(),
    effort: z.enum(["low", "medium", "high"]).nullish(),
    web: z.boolean().nullish(),
    code: z.boolean().nullish(),
    agent: z.string().max(64).nullish(),
    page: pageSchema.nullish(),
    selection: selectionSchema.nullish(),
    source: z.enum(["panel", "page", "home", "command", "why"]).nullish(),
});
export type AskBody = z.infer<typeof askSchema>;

export type AskContext = { db: Db; settings: Settings; session: Session; userId: number };

const json = (code: string, status: number, params: Record<string, unknown> = {}) => Response.json({ code, ...params }, { status });

export async function startAsk(c: AskContext, raw: unknown, now = new Date()): Promise<Response> {
    if (!allowed(c.session)) throw new ForbiddenError("AI yordamchiga ruxsat yo'q");
    const parsed = askSchema.safeParse(raw);
    if (!parsed.success) return json("bad_request", 400);
    const body = parsed.data;
    const rules = deps.rules();
    const key = deps.apiKey();
    if (!key) return json("llm_no_key", 503);
    try {
        checkLimits(c.db, rules, c.userId, now);
    } catch (exc) {
        if (exc instanceof AssistantError) return json(exc.code, 429, exc.params);
        throw exc;
    }
    if (body.chatId != null && !ownChat(c.db, body.chatId, c.userId)) return json("chat_not_found", 404);
    if (body.model && !modelsFor(c.session, rules).includes(body.model)) return json("model_not_allowed", 422, { model: body.model });
    if (body.web && !webAllowed(c.session)) throw new ForbiddenError("Veb qidiruvga ruxsat yo'q");
    if (body.code && !codeAllowed(c.session)) throw new ForbiddenError("Kod bajarishga ruxsat yo'q");
    const asked: AssistantRules = body.model ? { ...rules, model: body.model } : rules;
    const orgs = body.org?.filter(Boolean).length ? body.org.filter(Boolean) : defaultKeys(c.db);
    const orgNames = orgs === null ? null : allOrgs(c.db).filter((o) => orgs.includes(o.key)).map((o) => o.name);
    const modules = await deps.modules();
    const scope = scopeFor(c.db, c.session, modules, body.agent ?? null, body.chatId ?? null);
    if (scope === undefined) return json("agent_not_found", 404);
    const kit = kitFor(modules, c.session);
    const dbPath = readonlyPath(c.settings.databasePath);
    const llm = deps.makeLlm(asked, key);
    if (body.files?.length && !c.session.grants.includes(FILES_PERMISSION)) throw new ForbiddenError("Fayl biriktirishga ruxsat yo'q");
    const fileIds = body.files?.length ? await prepare(c.db, llm, { databasePath: c.settings.databasePath, rules: asked, userId: c.userId, ids: body.files }) : [];

    return streamed(() =>
        (send, signal) =>
            ask(c.db, {
                dbPath, rules: asked, kit, llm, question: body.question, locale: c.session.locale, userId: c.userId, chatId: body.chatId ?? null,
                orgNames, orgsChosen: !!body.org?.filter(Boolean).length, orgs, goods: goods(body.tkat, body.tkod), perms: c.session.grants, scope: c.session.scope, clarify: !scope, agent: scope, fileIds,
                effort: body.effort ?? undefined, web: body.web ?? false, code: body.code ?? false,
                focus: { customer: body.mijoz, product: body.kod, dan: body.dan, gacha: body.gacha, page: body.page, selection: body.selection }, emit: send, keep: body.keep ?? null, signal,
                source: body.source ?? undefined,
            }),
    );
}

export const answerSchema = z.object({
    messageId: z.number().int().positive(),
    answers: z.record(z.string().max(64), z.object({ selected: z.array(z.string().max(500)).max(4), other: z.string().max(QUESTION_MAX).optional() })),
    org: z.array(z.string()).max(50).nullish(),
    tkat: optStr,
    tkod: optStr,
});

export async function startAnswer(c: AskContext, raw: unknown): Promise<Response> {
    if (!allowed(c.session)) throw new ForbiddenError("AI yordamchiga ruxsat yo'q");
    const parsed = answerSchema.safeParse(raw);
    if (!parsed.success) return json("bad_request", 400);
    const body = parsed.data;
    const key = deps.apiKey();
    if (!key) return json("llm_no_key", 503);
    const rules = deps.rules();
    const model = rows<{ model: string }>(c.db, "SELECT model FROM assistant_messages WHERE id = :m", { m: body.messageId })[0]?.model;
    const asked: AssistantRules = model && rules.models.includes(model) ? { ...rules, model } : rules;
    const orgs = body.org?.filter(Boolean).length ? body.org.filter(Boolean) : defaultKeys(c.db);
    const kit = kitFor(await deps.modules(), c.session);
    const llm = deps.makeLlm(asked, key);
    return streamed(() => (send, signal) =>
        answerQuestion(c.db, {
            dbPath: readonlyPath(c.settings.databasePath), rules: asked, kit, llm, userId: c.userId, messageId: body.messageId, answers: body.answers,
            orgs, goods: goods(body.tkat, body.tkod), perms: c.session.grants, scope: c.session.scope, emit: send, locale: c.session.locale, signal,
        }),
    );
}

export function stopAnswer(db: Db, session: Session, userId: number, raw: unknown): Response {
    if (!allowed(session)) throw new ForbiddenError("AI yordamchiga ruxsat yo'q");
    const id = Number((raw as { chatId?: unknown } | null)?.chatId);
    if (!Number.isInteger(id) || !ownChat(db, id, userId)) return json("chat_not_found", 404);
    return Response.json({ ok: true, stopped: stopChat(id) });
}

export const feedbackSchema = z.object({ messageId: z.number().int().positive(), value: z.enum(["up", "down"]).nullable() });
export function feedback(db: Db, session: Session, userId: number, raw: unknown): Response {
    if (!allowed(session)) throw new ForbiddenError("AI yordamchiga ruxsat yo'q");
    const parsed = feedbackSchema.safeParse(raw);
    if (!parsed.success) return json("bad_request", 400);
    return setFeedback(db, userId, parsed.data.messageId, parsed.data.value) ? Response.json({ ok: true }) : json("not_found", 404);
}
