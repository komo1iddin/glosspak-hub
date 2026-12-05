import type { MessageParam } from "../../core/llm";
import { numbersIn } from "../../core/numbers";
import type { StepRecord } from "./schema";

export const MAX_UNVERIFIED = 20;

const DATE_DMY = /\b\d{1,2}\.\d{1,2}\.\d{4}\b/g;
const DATE_ISO = /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?\b/g;
const TIME = /\b\d{1,2}:\d{2}(?::\d{2})?\b/g;
const ALIAS = /(?<![\p{L}\p{N}])M-[0-9A-Za-z]+(?:-[0-9a-z]{1,4})?/gu;

export function ignored(n: number): boolean {
    if (!Number.isInteger(n)) return false;
    const a = Math.abs(n);
    return a <= 31 || (a >= 2000 && a <= 2100);
}

function clean(answer: string): string {
    return answer
        .replace(/<followups>[\s\S]*$/, " ")
        .replace(/\]\([^)]*\)/g, "] ")
        .replace(ALIAS, " ")
        .replace(DATE_ISO, " ")
        .replace(DATE_DMY, " ")
        .replace(TIME, " ");
}

export function known(sources: readonly unknown[]): number[] {
    const out: number[] = [];
    const walk = (v: unknown) => {
        if (typeof v === "number" && Number.isFinite(v)) out.push(Math.abs(v));
        else if (typeof v === "string") out.push(...numbersIn(v.replace(DATE_ISO, " ")).map(Math.abs));
        else if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === "object") Object.values(v).forEach(walk);
    };
    for (const s of sources) {
        if (typeof s !== "string") {
            walk(s);
            continue;
        }
        let parsed: unknown = s;
        try {
            parsed = JSON.parse(s);
        } catch {
        }
        walk(parsed);
    }
    return out;
}

function significant(n: number): number {
    const digits = Math.abs(n).toPrecision(15).replace(/e.*$/, "").replace(".", "").replace(/^0+/, "").replace(/0+$/, "");
    return Math.max(digits.length, 1);
}

export function matches(n: number, f: number): boolean {
    if (n === 0) return f === 0;
    if (Math.abs(f - n) <= n * 0.01) return true;
    const rounded = Number(f.toPrecision(Math.min(Math.max(significant(n), 2), 15)));
    return Math.abs(rounded - n) <= n * 1e-9;
}

export function unverifiedNumbers(answer: string, sources: readonly unknown[]): string[] {
    const facts = known(sources);
    const out: string[] = [];
    for (const raw of numbersIn(clean(answer))) {
        const n = Math.abs(raw);
        if (ignored(n)) continue;
        if (facts.some((f) => matches(n, f) || (f < 10 && !Number.isInteger(f) && matches(n, f * 100)))) continue;
        const shown = String(Number(n.toPrecision(12)));
        if (!out.includes(shown)) out.push(shown);
        if (out.length >= MAX_UNVERIFIED) break;
    }
    return out;
}

export function hasFiles(messages: readonly MessageParam[]): boolean {
    return messages.some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === "document" || b.type === "image"));
}

const CHECKED = new Set(["ok", "max_tokens"]);

export function verifyAnswer(a: { text: string; status: string; steps: readonly StepRecord[]; results: readonly string[]; question?: string; files?: boolean }): string[] | null {
    if (!CHECKED.has(a.status) || !a.text.trim() || a.files) return null;
    if (!a.steps.some((s) => !s.error) || a.steps.some((s) => s.tool === "web_search")) return null;
    return unverifiedNumbers(a.text, [...a.results, ...a.steps.map((s) => s.input), a.question ?? ""]);
}
