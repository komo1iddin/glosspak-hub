import "server-only";

import type { AgentKit } from "@/server/core/agentTools";
import type { Locale } from "@/server/core/auth";
import { nowLocal } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { costUsd, type ContentBlockParam, type Effort, type LLM, type MessageParam } from "@/server/core/llm";
import { ReadOnlyDB } from "@/server/core/readonly";
import { exec, rows, type Goods, type Orgs } from "@/server/core/sql";

import { documents } from "./documents";
import { run, type Emit } from "./loop";
import { system } from "./prompt";
import { answersForModel, answersFromReader, ASK_SPEC, checkQuestions, MAX_ASK_ROUNDS, questionsForReader } from "./question";
import type { AssistantRules } from "./rules";
import type { AssistantState, QuestionAnswer, StepRecord } from "./schema";
import { codeRun } from "./code";
import { memoryScope } from "./memory";
import { AssistantError, forReader, masker, monthCost, pausedState, type Asked } from "./service";
import { build } from "./tools";
import { withActions } from "./actions";
import { hasFiles, verifyAnswer } from "./verify";

export type AnswerOptions = {
    dbPath: string;
    rules: AssistantRules;
    kit: AgentKit;
    llm: LLM;
    userId: number | null;
    messageId: number;
    answers: Record<string, QuestionAnswer>;
    orgs?: Orgs;
    goods?: Goods | null;
    perms?: Iterable<string>;
    scope?: string | null;
    emit?: Emit;
    now?: Date;
    locale?: Locale;
    signal?: AbortSignal;
};

type Row = {
    id: number; chat_id: number; status: string; state: string | null; steps: string; model: string;
    input_tokens: number; cache_write_tokens: number; cache_read_tokens: number; output_tokens: number; cost_usd: number; duration_ms: number;
};

export async function answerQuestion(db: Db, o: AnswerOptions): Promise<Asked> {
    const row = rows<Row>(
        db,
        `SELECT m.id, m.chat_id, m.status, m.state, m.steps, m.model, m.input_tokens, m.cache_write_tokens, m.cache_read_tokens,
                m.output_tokens, m.cost_usd, m.duration_ms
           FROM assistant_messages m JOIN assistant_chats c ON c.id = m.chat_id
          WHERE m.id = :m AND m.role = 'assistant' AND m.superseded_at IS NULL AND c.deleted_at IS NULL AND c.user_id IS :u`,
        { m: o.messageId, u: o.userId },
    )[0];
    const state = row?.state ? (JSON.parse(row.state) as AssistantState) : null;
    const round = state?.asked.at(-1);
    if (!row || row.status !== "waiting_user" || !state?.pending || !round || round.answers) {
        throw new AssistantError("Bu savolga javob kutilmayapti", "question_not_waiting");
    }
    const now = o.now ?? new Date();
    if (monthCost(db, now) >= o.rules.monthlyBudgetUsd) {
        throw new AssistantError(`Bu oyning AI byudjeti ($${o.rules.monthlyBudgetUsd}) tugadi. Keyingi oy yana ishlaydi.`, "limit_budget", { budget: o.rules.monthlyBudgetUsd });
    }
    const mask = masker(db, o.rules.maskCustomers);
    const answers = answersFromReader(round.questions, questionsForReader(round.questions, mask), o.answers);
    round.answers = answers;
    const pending = state.pending;
    const messages: MessageParam[] = [
        ...(pending.messages as MessageParam[]),
        { role: "user", content: [...(pending.results as ContentBlockParam[]), { type: "tool_result", tool_use_id: pending.toolUseId, content: answersForModel(round.questions, answers, mask) }] },
    ];
    exec(db, "UPDATE assistant_chats SET updated_at = :n WHERE id = :c", { n: nowLocal(now), c: row.chat_id });
    const [say, flush] = forReader(o.emit, mask);
    say("chat", { chatId: row.chat_id });

    const ro = new ReadOnlyDB(o.dbPath, o.kit.views.map((v) => v.name), o.rules.maxRows, o.rules.queryTimeoutS);
    const [tools, fns] = build(o.kit, ro, { db, orgs: o.orgs ?? null, goods: o.goods ?? null, perms: new Set(o.perms ?? []), scope: o.scope ?? null }, mask, documents(o.dbPath, o.kit, o.rules, row.chat_id, mask, o.locale ?? "uz-Cyrl"), true, memoryScope(o.userId, "answer"));
    const started = performance.now();
    const results = earlierResults(messages);
    const ans = await run(o.llm, system(db, o.kit, o.rules.prompt), messages, [...withActions(o.rules.actions, db, o.userId, mask, tools, fns), ASK_SPEC], fns, o.rules.maxSteps, say, {
        startRound: pending.round,
        ask: { check: (input) => checkQuestions(input, mask), left: MAX_ASK_ROUNDS - state.asked.length },
        effort: pending.effort as Effort | undefined, webSearch: pending.web ? { maxUses: o.rules.web.maxUses } : undefined, signal: o.signal, results,
        code: codeRun(pending.code, o.dbPath, row.chat_id, pending.container),
    });
    flush();
    const u = ans.usage;
    const cost = costUsd(ans.model, u);
    const steps = [...(JSON.parse(row.steps || "[]") as StepRecord[]), ...ans.steps];
    const unverified = verifyAnswer({ text: ans.text, status: ans.status, steps, results, files: hasFiles(messages) });
    const next = pausedState(ans.paused, state.asked, { effort: pending.effort as Effort | undefined, web: pending.web, code: pending.code });
    exec(
        db,
        `UPDATE assistant_messages SET text = :t, steps = :steps, status = :status, model = :model, input_tokens = input_tokens + :i,
                cache_write_tokens = cache_write_tokens + :cw, cache_read_tokens = cache_read_tokens + :cr, output_tokens = output_tokens + :o,
                cost_usd = cost_usd + :cost, duration_ms = duration_ms + :ms, state = :state, unverified = :unv
          WHERE id = :id`,
        {
            id: row.id, t: ans.status === "error" ? (ans.errorCode ?? "") : ans.text, steps: JSON.stringify(steps), status: ans.status, model: ans.model || row.model,
            i: u.input, cw: u.cacheWrite, cr: u.cacheRead, o: u.output, cost, ms: Math.trunc(performance.now() - started), state: next ? JSON.stringify(next) : null,
            unv: unverified ? JSON.stringify(unverified) : null,
        },
    );
    return {
        chatId: row.chat_id, messageId: row.id, text: mask.unmask(ans.text, true), plain: mask.unmask(ans.text).replace(/\s*<followups>[\s\S]*?(?:<\/followups>|$)/, ""), status: ans.status, model: ans.model, costUsd: cost,
        steps: ans.steps, errorCode: ans.errorCode, errorMessage: ans.errorMessage, unverified,
        ...(ans.paused ? { questions: questionsForReader(ans.paused.questions, mask) } : {}),
    };
}

function earlierResults(messages: MessageParam[]): string[] {
    const out: string[] = [];
    for (const m of messages) {
        if (m.role !== "user" || !Array.isArray(m.content)) continue;
        for (const b of m.content) {
            if (b.type !== "tool_result" || b.is_error || typeof b.content !== "string") continue;
            out.push(b.content);
        }
    }
    return out;
}
