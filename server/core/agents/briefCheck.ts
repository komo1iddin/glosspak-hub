import { numbersIn } from "../numbers";

export type BriefItem = { code: string; ref: string; priority: "high" | "medium" | "low";   action?: string };
export type BriefOptions = { allowLatin?: readonly string[]; forbidden?: readonly string[]; actions?: readonly string[] };
export type Brief = { summary: { "uz-Cyrl": string; ru: string }; items: BriefItem[] };
export type Finding = { code: string; ref: string; data: Record<string, unknown> };

export const MAX_SUMMARY_LINES = 5;
export const MAX_ITEMS = 10;

export function briefSchema(codes: readonly string[], actions?: readonly string[]): Record<string, unknown> {
    const action = actions?.length ? { action: { type: "string", enum: [...actions] } } : {};
    return {
        type: "object",
        properties: {
            summary: {
                type: "object",
                properties: { "uz-Cyrl": { type: "string" }, ru: { type: "string" } },
                required: ["uz-Cyrl", "ru"],
                additionalProperties: false,
            },
            items: {
                type: "array",
                items: {
                    type: "object",
                    properties: { code: { type: "string", enum: [...codes] }, ref: { type: "string" }, priority: { type: "string", enum: ["high", "medium", "low"] }, ...action },
                    required: ["code", "ref", "priority", ...Object.keys(action)],
                    additionalProperties: false,
                },
            },
        },
        required: ["summary", "items"],
        additionalProperties: false,
    };
}

const DATE_DMY = /\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/g;
const DATE_ISO = /\b(\d{4})-(\d{2})-(\d{2})\b/g;

function facts(input: unknown): { numbers: number[]; dates: Set<string>; words: Set<string> } {
    const numbers: number[] = [];
    const dates = new Set<string>();
    const words = new Set<string>();
    const walk = (v: unknown) => {
        if (typeof v === "number" && Number.isFinite(v)) numbers.push(v);
        else if (typeof v === "string") {
            for (const m of v.matchAll(DATE_ISO)) dates.add(m[0]);
            numbers.push(...numbersIn(v.replace(DATE_ISO, " ")));
            for (const w of v.match(/[A-Za-z][A-Za-z'.-]*/g) ?? []) words.add(w.toLowerCase());
        } else if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === "object") Object.values(v).forEach(walk);
    };
    walk(input);
    return { numbers, dates, words };
}

const LOOKALIKE: Record<string, string> = { A: "АA", B: "ВB", C: "СC", E: "ЕE", H: "НH", K: "КK", M: "МM", O: "ОO", P: "РP", T: "ТT", X: "ХX", a: "аa", c: "сc", e: "еe", o: "оo", p: "рp", x: "хx" };
const escape = (ch: string) => ch.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");

export function fixCodes(text: string, refs: readonly string[]): string {
    let out = text;
    for (const ref of refs) {
        if (!/[A-Za-z]/.test(ref)) continue;
        const pattern = [...ref].map((ch) => (LOOKALIKE[ch] ? `[${LOOKALIKE[ch]}]` : escape(ch))).join("");
        out = out.replace(new RegExp(pattern, "g"), ref);
    }
    return out;
}

const near = (a: number, b: number) => (b === 0 ? a === 0 : Math.abs(a - b) <= Math.abs(b) * 0.01);

export function checkBrief(raw: string, input: Record<string, unknown>, findings: readonly Finding[], opts: BriefOptions = {}): Brief | string {
    let b: Brief;
    try {
        b = JSON.parse(raw) as Brief;
    } catch {
        return "schema";
    }
    if (!b || typeof b.summary?.["uz-Cyrl"] !== "string" || typeof b.summary?.ru !== "string" || !Array.isArray(b.items)) return "schema";
    if (b.items.length > MAX_ITEMS) b.items = b.items.slice(0, MAX_ITEMS);
    const known = new Set(findings.map((f) => `${f.code}/${f.ref}`));
    for (const it of b.items) if (!known.has(`${it.code}/${it.ref}`)) return `ref:${it.code}/${it.ref}`;
    if (opts.actions?.length) for (const it of b.items) if (!it.action || !opts.actions.includes(it.action)) return `action:${it.code}/${it.ref}`;
    const f = facts({ input, findings });
    const refs = [...new Set(findings.map((x) => x.ref))];
    for (const lang of ["uz-Cyrl", "ru"] as const) {
        b.summary[lang] = fixCodes(b.summary[lang], refs).replace(/\s+—\s+/g, ": ");
        const text = b.summary[lang].trim();
        if (!text) return "schema";
        if (text.split("\n").filter((l) => l.trim()).length > MAX_SUMMARY_LINES) return "lines";
        for (const m of text.matchAll(DATE_DMY)) {
            const iso = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
            if (!f.dates.has(iso)) return `date:${m[0]}`;
        }
        for (const m of text.matchAll(DATE_ISO)) if (!f.dates.has(m[0])) return `date:${m[0]}`;
        const plain = text.replace(DATE_DMY, " ").replace(DATE_ISO, " ");
        for (const n of numbersIn(plain)) {
            if (!f.numbers.some((x) => near(Math.abs(n), Math.abs(x)))) return `number:${n}`;
        }
        for (const w of opts.forbidden ?? []) if (text.toLowerCase().includes(w.toLowerCase())) return `forbidden:${w}`;
        if (lang === "uz-Cyrl") {
            const allowed = new Set([...(opts.allowLatin ?? []).map((x) => x.toLowerCase()), ...f.words]);
            for (const w of text.match(/[A-Za-z][A-Za-z'.-]*/g) ?? []) if (!allowed.has(w.toLowerCase()) && !allowed.has(w.replace(/[.'-]+$/, "").toLowerCase())) return `latin:${w}`;
        }
    }
    return b;
}
