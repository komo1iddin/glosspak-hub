import type Anthropic from "@anthropic-ai/sdk";

import { pyRound } from "./round";

export type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
export type SystemBlock = Anthropic.Beta.Messages.BetaTextBlockParam;
export type ContentBlock = Anthropic.Beta.Messages.BetaContentBlock;
export type ContentBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

export const PRICES: Readonly<Record<string, readonly [number, number, number]>> = {
    "claude-sonnet-5-5": [2.0, 10.0, 0.1],
    "claude-sonnet-5": [2.0, 10.0, 0.2],
    "claude-opus-5-5": [4.0, 20.0, 0.2],
    "claude-opus-5": [5.0, 25.0, 0.5],
    "claude-fable-5-2": [8.0, 40.0, 0.2],
    "claude-fable-5": [10.0, 50.0, 1.0],
    "claude-haiku-5-5": [0.1, 0.5, 0.01],
};

export type Usage = {
    input: number; cacheWrite: number; cacheRead: number; output: number;
    web?: number;
    code?: number;
};

export const WEB_SEARCH_USD = 0.01;

export const CODE_CONTAINER_USD = 0.005;

export function emptyUsage(): Usage {
    return { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
}

export function addUsage(total: Usage, other: Usage): Usage {
    total.input += other.input;
    total.cacheWrite += other.cacheWrite;
    total.cacheRead += other.cacheRead;
    total.output += other.output;
    if (other.web) total.web = (total.web ?? 0) + other.web;
    if (other.code) total.code = (total.code ?? 0) + other.code;
    return total;
}

function dearest(): readonly [number, number, number] {
    return Object.values(PRICES).reduce((a, b) => (b[0] > a[0] || (b[0] === a[0] && (b[1] > a[1] || (b[1] === a[1] && b[2] > a[2]))) ? b : a));
}

export function costUsd(model: string, u: Usage): number {
    const [inp, out, read] = PRICES[model] ?? dearest();
    const total = u.input * inp + u.cacheWrite * inp * 1.25 + u.cacheRead * read + u.output * out;
    return pyRound(total / 1_000_000 + (u.web ?? 0) * WEB_SEARCH_USD + (u.code ?? 0) * CODE_CONTAINER_USD, 6);
}

export type Turn = {
    content: ContentBlock[];
    stopReason: string;
    model: string;
    usage: Usage;
    container?: string | null;
    containerExpiresAt?: string | null;
};

export type ToolCall = { id: string; name: string; input: Record<string, unknown> };

export function turnText(t: Turn, docs?: readonly DocRef[]): string {
    return t.content.map((b) => (b.type === "text" ? b.text + webCites(b.citations, docs) : "")).join("");
}

export type DocRef = { title: string; url: string | null };

export function webCites(citations: unknown, docs?: readonly DocRef[]): string {
    if (!Array.isArray(citations)) return "";
    const seen = new Set<string>();
    let out = "";
    const clean = (s: string | null | undefined) => (s ?? "").replace(/["\n)]/g, " ").trim();
    type Cite = { type?: string; url?: string; title?: string | null; document_index?: number; document_title?: string | null; start_page_number?: number };
    for (const c of citations as Cite[]) {
        if (c.type === "web_search_result_location" && c.url && !seen.has(c.url)) {
            seen.add(c.url);
            out += ` [web](${c.url} "${clean(c.title)}")`;
        } else if ((c.type === "page_location" || c.type === "char_location") && typeof c.document_index === "number") {
            const doc = docs?.[c.document_index];
            if (!doc?.url) continue;
            const href = c.type === "page_location" && c.start_page_number ? `${doc.url}#page=${c.start_page_number}` : doc.url;
            if (seen.has(href)) continue;
            seen.add(href);
            out += ` [doc](${href} "${clean(c.document_title ?? doc.title)}")`;
        }
    }
    return out;
}

export function turnToolCalls(t: Turn): ToolCall[] {
    return t.content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, name: b.name, input: (b.input ?? {}) as Record<string, unknown> }] : []));
}

export type ToolSpec = { name: string; description: string; inputSchema: Record<string, unknown>; strict: boolean };

export type TurnRequest = {
    system: SystemBlock[];
    messages: MessageParam[];
    tools: ToolSpec[];
    onText?: (text: string) => void;
    effort?: Effort;
    webSearch?: { maxUses: number };
    code?: { skills: readonly string[]; container?: string | null };
    format?: Record<string, unknown>;
    signal?: AbortSignal;
    docs?: readonly DocRef[];
    onThinking?: (text: string) => void;
};

export type UploadFile = { name: string; type: string; bytes: Uint8Array };

export interface LLM {
    turn(req: TurnRequest): Promise<Turn>;
    upload(file: UploadFile): Promise<string>;
    remove(fileId: string): Promise<void>;
    download?(fileId: string): Promise<UploadFile>;
}

export function fakeText(text: string, usage: Usage = emptyUsage(), model = "claude-sonnet-5-5"): Turn {
    return { content: [{ type: "text", text, citations: null }], stopReason: "end_turn", model, usage };
}

export function fakeTool(name: string, args: Record<string, unknown>, callId = "t1", model = "claude-sonnet-5-5"): Turn {
    return { content: [{ type: "tool_use", id: callId, name, input: args }], stopReason: "tool_use", model, usage: emptyUsage() };
}
