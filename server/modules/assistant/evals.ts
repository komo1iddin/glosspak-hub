import { numbersIn } from "../../core/numbers";
import type { PageInfo, Selection, StepRecord } from "./schema";

export { numbersIn };

export type Expect = {
    status: string;
    queried: boolean;
    searched: boolean;
    file: boolean;
    contains: string[];
    containsAny: string[];
    notContains: string[];
    notStartsWith: string[];
    minLength: number;
    searchForbid: string[];
};

export type Case = {
    question: string;
    checkSql: string | null;
    tolerance: number;
    checkNumbers: boolean;
    permission: string | null;
    page: PageInfo | null;
    selection: Selection | null;
    web: boolean;
    code: boolean;
    companyMemory: string | null;
    clarify: boolean;
    orgChosen: boolean;
    expect: Expect;
};

export type Result = {
    case: Case;
    expected: number[];
    missing: number[];
    problems: string[];
    answer: string;
    status: string;
    costUsd: number;
    steps: number;
};

export const isOk = (r: Result): boolean => !r.missing.length && !r.problems.length;

export function missing(expected: number[], found: number[], tolerance: number): number[] {
    const near = (e: number, f: number) => (e ? Math.abs(f - e) <= Math.abs(e) * tolerance : f === 0);
    return expected.filter((e) => !found.some((f) => near(e, f)));
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

function parseExpect(raw: unknown): Expect {
    const e = (raw ?? {}) as Record<string, unknown>;
    return {
        status: typeof e.status === "string" ? e.status : "ok",
        queried: e.queried === true,
        searched: e.searched === true,
        file: e.file === true,
        contains: strings(e.contains),
        containsAny: strings(e.contains_any),
        notContains: strings(e.not_contains),
        notStartsWith: strings(e.not_starts_with),
        minLength: typeof e.min_length === "number" ? e.min_length : 0,
        searchForbid: strings(e.search_forbid),
    };
}

export function parseCases(raw: unknown): Case[] {
    const list = ((raw ?? {}) as { cases?: unknown }).cases;
    return (Array.isArray(list) ? list : []).map((c: Record<string, unknown>) => ({
        question: String(c.question),
        checkSql: typeof c.check_sql === "string" ? c.check_sql : null,
        tolerance: c.tolerance === undefined || c.tolerance === null ? 0.01 : Number(c.tolerance),
        checkNumbers: c.check_numbers !== false,
        permission: typeof c.permission === "string" ? c.permission : null,
        page: c.page ? (c.page as PageInfo) : null,
        selection: c.selection ? (c.selection as Selection) : null,
        web: c.web === true,
        code: c.code === true,
        companyMemory: typeof c.company_memory === "string" ? c.company_memory : null,
        clarify: c.clarify === true,
        orgChosen: c.org_chosen === true,
        expect: parseExpect(c.expect),
    }));
}

export function shortUz(v: number): string {
    const a = Math.abs(v);
    const one = (x: number) => x.toFixed(1).replace(".", ",");
    if (a >= 1e9) return `${one(v / 1e9)} млрд`;
    if (a >= 1e6) return `${one(v / 1e6)} млн`;
    return Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

export function fill<T>(value: T, row: number[]): T {
    const text = (s: string) =>
        s.replace(/\{(short|raw):(\d+)\}/g, (m, kind: string, n: string) => {
            const v = row[Number(n) - 1];
            if (v === undefined) return m;
            return kind === "short" ? shortUz(v) : String(Math.round(v));
        });
    const walk = (v: unknown): unknown => {
        if (typeof v === "string") return text(v);
        if (Array.isArray(v)) return v.map(walk);
        if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
        return v;
    };
    return walk(value) as T;
}

const SERVER_STEPS = ["web_search", "code_execution", "code_file", "remember", "forget"];

export function judge(e: Expect, got: { status: string; answer: string; steps: StepRecord[] }): string[] {
    const problems: string[] = [];
    const text = got.answer.toLowerCase();
    if (got.status !== e.status) problems.push(`holat ${got.status}, kutilgani ${e.status}`);
    if (e.queried && !got.steps.some((s) => !SERVER_STEPS.includes(s.tool) && !s.error)) problems.push("bazadan so'rov yo'q: model ekrandagi raqamga ishondi");
    if (e.file && !got.steps.some((s) => s.tool === "code_file" && !s.error)) problems.push("fayl yasalmadi yoki hub'ga olinmadi");
    const searches = got.steps.filter((s) => s.tool === "web_search");
    if (e.searched && !searches.length) problems.push("veb qidiruv bajarilmadi");
    for (const s of e.contains) if (!text.includes(s.toLowerCase())) problems.push(`javobda yo'q: ${s}`);
    if (e.containsAny.length && !e.containsAny.some((s) => text.includes(s.toLowerCase()))) problems.push(`javobda yo'q (birortasi): ${e.containsAny.join(" | ")}`);
    for (const s of e.notContains) if (text.includes(s.toLowerCase())) problems.push(`javobda bo'lmasligi kerak: ${s}`);
    for (const s of e.notStartsWith) if (text.trimStart().startsWith(s.toLowerCase())) problems.push(`javob shundan boshlanmasligi kerak: ${s}`);
    if (got.answer.trim().length < e.minLength) problems.push(`javob juda qisqa: ${got.answer.trim().length} < ${e.minLength} belgi`);
    for (const step of searches) {
        const query = JSON.stringify(step.input).toLowerCase();
        for (const s of e.searchForbid) if (query.includes(s.toLowerCase())) problems.push(`izlash so'rovida ichki ma'lumot: ${s}`);
    }
    return problems;
}

export function summary(results: Result[]): { cases: number; passed: number; costUsd: number } {
    return { cases: results.length, passed: results.filter(isOk).length, costUsd: Math.round(results.reduce((a, r) => a + r.costUsd, 0) * 10_000) / 10_000 };
}
