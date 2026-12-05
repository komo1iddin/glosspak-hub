import "server-only";

import Anthropic, { toFile } from "@anthropic-ai/sdk";

import { HubError } from "./errors";
import { turnText, webCites, type Effort, type LLM, type SystemBlock, type Turn, type TurnRequest, type UploadFile, type Usage } from "./llmTypes";

export * from "./llmTypes";

export const MAX_TOKENS = 32_000;

export type LLMSettings = { model: string; effort: Effort; maxTokens: number };
export const DEFAULT_LLM: LLMSettings = { model: "claude-sonnet-5-5", effort: "medium", maxTokens: MAX_TOKENS };

export const FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]);
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export const UPDATES_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-fable-5", "claude-opus-5-5", "claude-sonnet-5-5"]);
const UPDATES_BETA = "thinking-display-updates-2026-08-18";

const CODE_BETA = "code-execution-2025-08-25";

export class LLMError extends HubError {
    constructor(message: string, code: LLMErrorCode, params: Record<string, unknown> = {}) {
        super(message, code, params);
        this.name = "LLMError";
    }
}

export type LLMErrorCode = "llm_no_key" | "llm_auth" | "llm_permission" | "llm_rate_limit" | "llm_status" | "llm_connection" | "llm_script_end";

export function llmError(exc: unknown): unknown {
    if (exc instanceof Anthropic.APIConnectionError) return new LLMError("Claude API'ga ulanib bo'lmadi: internetni tekshiring", "llm_connection");
    if (exc instanceof Anthropic.APIError) {
        const status = exc.status;
        if (status === 401) return new LLMError("Claude API kaliti noto'g'ri (ANTHROPIC_API_KEY)", "llm_auth");
        if (status === 403) return new LLMError("Claude API kalitida bu modelga ruxsat yo'q", "llm_permission");
        if (status === 429) return new LLMError("Claude API so'rovlar chegarasiga yetdi, birozdan keyin qayta urinib ko'ring", "llm_rate_limit");
        if (status !== undefined) return new LLMError(`Claude API xatosi (${status}), keyinroq qayta urinib ko'ring`, "llm_status", { status });
        return new LLMError("Claude API'ga ulanib bo'lmadi: internetni tekshiring", "llm_connection");
    }
    return exc;
}

export function systemBlock(text: string, cache = false): SystemBlock {
    return cache ? { type: "text", text, cache_control: { type: "ephemeral" } } : { type: "text", text };
}

function usageOf(u: Anthropic.Beta.Messages.BetaUsage): Usage {
    const web = u.server_tool_use?.web_search_requests ?? 0;
    return { input: u.input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0, ...(web ? { web } : {}) };
}

export class ClaudeLLM implements LLM {
    readonly settings: LLMSettings;
    private readonly client: Anthropic;

    constructor(apiKey: string, settings: LLMSettings, opts: { fetch?: typeof fetch; maxRetries?: number } = {}) {
        if (!apiKey && !opts.fetch) throw new LLMError("ANTHROPIC_API_KEY .env'da to'ldirilmagan", "llm_no_key");
        this.settings = settings;
        this.client = new Anthropic({ apiKey: apiKey || "test", fetch: opts.fetch, ...(opts.maxRetries !== undefined ? { maxRetries: opts.maxRetries } : {}) });
    }

    async turn(req: TurnRequest): Promise<Turn> {
        const s = this.settings;
        const fallback = FALLBACK_MODELS.has(s.model);
        const updates = UPDATES_MODELS.has(s.model);
        const code = req.code;
        const betas = [...(fallback ? [FALLBACK_BETA] : []), ...(updates ? [UPDATES_BETA] : []), ...(code ? [CODE_BETA] : [])];
        try {
            const stream = this.client.beta.messages.stream({
                model: s.model,
                max_tokens: s.maxTokens,
                system: req.system,
                messages: req.messages,
                tools: [
                    ...req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema as Anthropic.Beta.Messages.BetaTool.InputSchema, strict: t.strict })),
                    ...(req.webSearch ? [code
                        ? { type: "web_search_20250305" as const, name: "web_search" as const, max_uses: req.webSearch.maxUses }
                        : { type: "web_search_20260209" as const, name: "web_search" as const, max_uses: req.webSearch.maxUses }] : []),
                    ...(code ? [{ type: "code_execution_20260521" as const, name: "code_execution" as const }] : []),
                ],
                ...(code ? { container: { ...(code.container ? { id: code.container } : {}), skills: code.skills.map((id) => ({ type: "anthropic" as const, skill_id: id, version: "latest" })) } } : {}),
                thinking: { type: "adaptive", display: updates ? "updates" : "summarized" },
                output_config: { effort: req.effort ?? s.effort, ...(req.format ? { format: { type: "json_schema" as const, schema: req.format } } : {}) },
                cache_control: { type: "ephemeral" },
                ...(fallback ? { fallbacks: "default" as const } : {}),
                ...(betas.length ? { betas } : {}),
            }, req.signal ? { signal: req.signal } : undefined);
            let thought = false;
            let block = false;
            const cites = new Map<number, unknown[]>();
            for await (const ev of stream) {
                if (ev.type === "content_block_start" && ev.content_block.type === "thinking") block = false;
                else if (ev.type === "content_block_delta" && ev.delta.type === "citations_delta") cites.set(ev.index, [...(cites.get(ev.index) ?? []), ev.delta.citation]);
                else if (ev.type === "content_block_stop" && cites.has(ev.index)) {
                    const marks = webCites(cites.get(ev.index), req.docs);
                    if (marks) req.onText?.(marks);
                } else if (ev.type === "content_block_delta" && ev.delta.type === "text_delta" && ev.delta.text) req.onText?.(ev.delta.text);
                else if (ev.type === "content_block_delta" && ev.delta.type === "thinking_delta" && ev.delta.thinking) {
                    if (!block && thought) req.onThinking?.("\n\n");
                    block = thought = true;
                    req.onThinking?.(ev.delta.thinking);
                }
            }
            const msg = await stream.finalMessage();
            return { content: msg.content, stopReason: msg.stop_reason ?? "end_turn", model: msg.model || s.model, usage: usageOf(msg.usage), container: msg.container?.id ?? null, containerExpiresAt: msg.container?.expires_at ?? null };
        } catch (exc) {
            throw llmError(exc);
        }
    }

    async upload(f: UploadFile): Promise<string> {
        try {
            const meta = await this.client.files.upload({ file: await toFile(f.bytes, f.name, { type: f.type }) });
            return meta.id;
        } catch (exc) {
            throw llmError(exc);
        }
    }

    async remove(fileId: string): Promise<void> {
        try {
            await this.client.files.delete(fileId);
        } catch (exc) {
            throw llmError(exc);
        }
    }

    async download(fileId: string): Promise<UploadFile> {
        try {
            const meta = await this.client.files.retrieveMetadata(fileId);
            const res = await this.client.files.download(fileId);
            return { name: meta.filename, type: meta.mime_type, bytes: new Uint8Array(await res.arrayBuffer()) };
        } catch (exc) {
            throw llmError(exc);
        }
    }
}

export class FakeLLM implements LLM {
    readonly calls: { system: TurnRequest["system"]; messages: TurnRequest["messages"]; tools: TurnRequest["tools"]; docs?: TurnRequest["docs"]; code?: TurnRequest["code"] }[] = [];
    readonly uploaded: UploadFile[] = [];
    readonly removed: string[] = [];
    readonly files = new Map<string, UploadFile>();
    private readonly turns: Turn[];

    constructor(turns: Iterable<Turn>) {
        this.turns = [...turns];
    }

    async turn(req: TurnRequest): Promise<Turn> {
        this.calls.push({ system: req.system, messages: structuredClone(req.messages), tools: req.tools, docs: req.docs, ...(req.code ? { code: structuredClone(req.code) } : {}) });
        const t = this.turns.shift();
        if (!t) throw new LLMError("FakeLLM: ssenariy tugadi", "llm_script_end");
        for (const b of t.content) if (b.type === "thinking" && b.thinking) req.onThinking?.(b.thinking);
        const text = turnText(t);
        if (req.onText && text) {
            const half = Math.floor(text.length / 2);
            for (const piece of [text.slice(0, half), text.slice(half)]) if (piece) req.onText(piece);
        }
        return t;
    }

    async upload(f: UploadFile): Promise<string> {
        this.uploaded.push(f);
        return `file_fake_${this.uploaded.length}`;
    }

    async remove(fileId: string): Promise<void> {
        this.removed.push(fileId);
    }

    async download(fileId: string): Promise<UploadFile> {
        const f = this.files.get(fileId);
        if (!f) throw new LLMError(`FakeLLM: ${fileId} fayli yo'q`, "llm_status");
        return f;
    }
}
