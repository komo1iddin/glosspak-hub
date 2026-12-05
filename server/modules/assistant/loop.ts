import "server-only";

import { HubError } from "@/server/core/errors";
import { addUsage, emptyUsage, LLMError, turnText, turnToolCalls, type ContentBlockParam, type DocRef, type Effort, type Turn, type LLM, type MessageParam, type SystemBlock, type ToolSpec, type UploadFile, type Usage } from "@/server/core/llm";

import { ASK_USER } from "./question";
import type { Question, StepRecord } from "./schema";

export type Emit = (kind: string, data: Record<string, unknown>) => void;
export type ToolFn = (args: Record<string, unknown>) => unknown;

export const LAST_STEP =
    "This was the last allowed data request. Write the final answer now from the results above; " +
    "do not call any more tools. Say what could not be checked.";

export type AnswerStatus = "ok" | "refused" | "max_tokens" | "max_steps" | "error" | "waiting_user" | "stopped";

export type Paused = {
    questions: Question[]; messages: MessageParam[]; results: ContentBlockParam[]; toolUseId: string; round: number;
    container?: { id: string; expiresAt: string | null } | null;
};

export type AskRule = { check: (input: Record<string, unknown>) => Question[] | string; left: number };

export const ASK_LIMIT =
    "You have already asked the reader as many clarifying questions as allowed. Answer now with the most likely " +
    "interpretation and state which interpretation you used.";

export class ToolError extends HubError {
    constructor(message: string) {
        super(message, "tool");
        this.name = "ToolError";
    }
}

export type Answer = {
    text: string;
    status: AnswerStatus;
    model: string;
    steps: StepRecord[];
    usage: Usage;
    turns: number;
    errorCode?: string;
    errorMessage?: string;
    paused?: Paused;
};

function toJson(v: unknown): string {
    return JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? String(x) : x instanceof Set ? [...x] : x instanceof Map ? Object.fromEntries(x) : x)) ?? "null";
}

async function runTool(fn: ToolFn | undefined, name: string, args: Record<string, unknown>): Promise<[string, StepRecord]> {
    const step: StepRecord = { tool: name, input: args, rows: null, error: "", ms: 0 };
    const started = performance.now();
    let content = "";
    try {
        if (!fn) throw new ToolError(`'${name}' degan tool yo'q`);
        const out = await fn(args);
        if (out && typeof out === "object" && Array.isArray((out as { rows?: unknown }).rows)) step.rows = (out as { rows: unknown[] }).rows.length;
        content = toJson(out);
    } catch (exc) {
        if (exc instanceof HubError) {
            step.error = exc.message;
        } else {
            console.error(`assistant tool ${name} failed`, exc);
            step.error = `tool ichida xato: ${exc instanceof Error ? exc.name : typeof exc}`;
        }
    }
    step.ms = Math.trunc(performance.now() - started);
    return [step.error || content, step];
}

export function webSteps(turn: Turn): StepRecord[] {
    const out: StepRecord[] = [];
    for (const b of turn.content) {
        if (b.type !== "server_tool_use" || b.name !== "web_search") continue;
        const result = turn.content.find((r) => r.type === "web_search_tool_result" && r.tool_use_id === b.id) as { content?: unknown } | undefined;
        const content = result?.content;
        const error = content && !Array.isArray(content) ? String((content as { error_code?: string }).error_code ?? "error") : "";
        out.push({ tool: "web_search", input: b.input as Record<string, unknown>, rows: Array.isArray(content) ? content.length : null, error, ms: 0 });
    }
    return out;
}

export function codeSteps(turn: Turn): StepRecord[] {
    const out: StepRecord[] = [];
    for (const b of turn.content) {
        if (b.type !== "server_tool_use" || (b.name !== "bash_code_execution" && b.name !== "text_editor_code_execution")) continue;
        const result = turn.content.find((r) => (r.type === "bash_code_execution_tool_result" || r.type === "text_editor_code_execution_tool_result") && r.tool_use_id === b.id) as
            { content?: { type?: string; error_code?: string; return_code?: number } } | undefined;
        const c = result?.content;
        const error = c?.type?.endsWith("_error") ? String(c.error_code ?? "error") : c?.return_code ? `exit ${c.return_code}` : "";
        out.push({ tool: "code_execution", input: b.input as Record<string, unknown>, rows: null, error, ms: 0 });
    }
    return out;
}

export function codeOutputs(turn: Turn): string[] {
    return turn.content.flatMap((b) => (b.type === "bash_code_execution_tool_result" && b.content.type === "bash_code_execution_result" && b.content.stdout ? [b.content.stdout] : []));
}

export function codeFiles(turn: Turn): string[] {
    const ids: string[] = [];
    for (const b of turn.content) {
        if (b.type !== "bash_code_execution_tool_result" || b.content.type !== "bash_code_execution_result") continue;
        for (const f of b.content.content) if (f.type === "bash_code_execution_output" && !ids.includes(f.file_id)) ids.push(f.file_id);
    }
    return ids;
}

export const NO_SOURCE_TOOLS: ReadonlySet<string> = new Set(["remember", "forget"]);

export const MAX_PAUSES = 6;

export type CodeRun = { skills: readonly string[]; save: (file: UploadFile) => string;   container?: string | null };

export const fileLink = (name: string, url: string): string => `[${name.replace(/[[\]\n]/g, " ").trim() || "file"}](${url})`;

export async function run(
    llm: LLM,
    system: SystemBlock[],
    messages: MessageParam[],
    specs: ToolSpec[],
    tools: Record<string, ToolFn>,
    maxSteps: number,
    emit?: Emit,
    opts: { startRound?: number; ask?: AskRule; effort?: Effort; webSearch?: { maxUses: number }; code?: CodeRun; docs?: readonly DocRef[]; signal?: AbortSignal; results?: string[] } = {},
): Promise<Answer> {
    const say: Emit = emit ?? (() => {});
    const code = opts.code;
    let container: string | null = code?.container ?? null;
    let expiresAt: string | null = null;
    let pauses = 0;
    const links: string[] = [];
    const seen = new Set<string>();
    const keepFiles = async (turn: Turn) => {
        if (!code) return;
        for (const id of codeFiles(turn)) {
            if (seen.has(id)) continue;
            seen.add(id);
            const step: StepRecord = { tool: "code_file", input: { file_id: id }, rows: null, error: "", ms: 0 };
            const started = performance.now();
            try {
                if (!llm.download) throw new ToolError("download yo'q");
                const f = await llm.download(id);
                links.push(fileLink(f.name, code.save(f)));
                step.input = { file_id: id, name: f.name };
            } catch (exc) {
                console.error(`assistant code file ${id} failed`, exc);
                step.error = exc instanceof Error ? exc.message : String(exc);
            }
            step.ms = Math.trunc(performance.now() - started);
            ans.steps.push(step);
        }
    };
    const withLinks = (text: string) => {
        if (!links.length) return text;
        const tail = `${text ? "\n\n" : ""}${links.join("\n")}`;
        say("text", { text: tail });
        return `${text}${tail}`;
    };
    let partial = "";
    const stopped = () => ({ ...ans, text: partial.trim(), status: "stopped" as const });
    const msgs = [...messages];
    const ans: Answer = { text: "", status: "ok", model: "", steps: [], usage: emptyUsage(), turns: 0 };
    for (let round = opts.startRound ?? 0; round <= maxSteps; round++) {
        if (opts.signal?.aborted) return stopped();
        partial = "";
        let turn;
        try {
            turn = await llm.turn({
                system, messages: msgs, tools: specs, effort: opts.effort, webSearch: opts.webSearch, docs: opts.docs, signal: opts.signal,
                ...(code ? { code: { skills: code.skills, container } } : {}),
                onText: (t) => ((partial += t), say("text", { text: t })), onThinking: (t) => say("thinking", { text: t }),
            });
        } catch (exc) {
            if (opts.signal?.aborted) return stopped();
            if (!(exc instanceof LLMError)) throw exc;
            return { ...ans, status: "error", errorCode: exc.code, errorMessage: exc.message };
        }
        addUsage(ans.usage, turn.usage);
        ans.model = turn.model;
        ans.turns += 1;
        if (code && turn.container && turn.container !== container) {
            container = turn.container;
            ans.usage.code = (ans.usage.code ?? 0) + 1;
        }
        if (code && turn.containerExpiresAt) expiresAt = turn.containerExpiresAt;
        if (turn.stopReason === "refusal") return { ...ans, status: "refused" };
        for (const step of [...webSteps(turn), ...codeSteps(turn)]) {
            say("tool", { name: step.tool, input: step.input });
            ans.steps.push(step);
            say("tool_done", { ...step });
        }
        await keepFiles(turn);
        if (code) opts.results?.push(...codeOutputs(turn));
        if (turn.stopReason === "pause_turn") {
            msgs.push({ role: "assistant", content: turn.content as ContentBlockParam[] });
            if (pauses++ < MAX_PAUSES) round--;
            continue;
        }
        const calls = turnToolCalls(turn);
        if (turn.stopReason !== "tool_use" || !calls.length) {
            return { ...ans, text: withLinks(turnText(turn, opts.docs)), status: turn.stopReason === "max_tokens" ? "max_tokens" : "ok" };
        }
        if (round === maxSteps) return { ...ans, text: withLinks(""), status: "max_steps" };
        say("turn_end", {});
        msgs.push({ role: "assistant", content: turn.content as ContentBlockParam[] });
        const results: ContentBlockParam[] = [];
        let asked: { id: string; questions: Question[] } | null = null;
        for (const call of calls) {
            if (call.name === ASK_USER) {
                const checked = !opts.ask ? `'${ASK_USER}' is not available here.` : opts.ask.left <= 0 ? ASK_LIMIT : opts.ask.check(call.input);
                if (typeof checked === "string" || asked) results.push({ type: "tool_result", tool_use_id: call.id, content: typeof checked === "string" ? checked : "ask_user: one call per turn.", is_error: true });
                else asked = { id: call.id, questions: checked };
                continue;
            }
            say("tool", { name: call.name, input: call.input });
            const [content, step] = await runTool(tools[call.name], call.name, call.input);
            ans.steps.push(step);
            if (!step.error && !NO_SOURCE_TOOLS.has(call.name)) opts.results?.push(content);
            say("tool_done", { ...step });
            results.push({ type: "tool_result", tool_use_id: call.id, content, ...(step.error ? { is_error: true } : {}) });
        }
        if (asked) {
            return { ...ans, status: "waiting_user", paused: { questions: asked.questions, messages: msgs, results, toolUseId: asked.id, round: round + 1, container: container ? { id: container, expiresAt } : null } };
        }
        if (round === maxSteps - 1) results.push({ type: "text", text: LAST_STEP });
        msgs.push({ role: "user", content: results });
    }
    return ans;
}
