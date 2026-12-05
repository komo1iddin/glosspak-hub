import "server-only";

import type { ToolSpec } from "@/server/core/llm";

import type { Masker } from "./mask";
import type { AskedRound, Question, QuestionAnswer } from "./schema";

export const ASK_USER = "ask_user";
export const MAX_ASK_ROUNDS = 2;

export const ASK_SPEC: ToolSpec = {
    name: ASK_USER,
    description:
        "Ask the reader 1-4 short clarifying questions with 2-4 options each, and wait for the answer. Use it only when the " +
        "question is ambiguous in a way that changes the answer: several employees or customers match a name, a period " +
        "can mean two different date ranges, it is unclear which legal entity (when the reader did not choose them), or " +
        "whether sales are counted by the customer's manager or by the document's employee. Build the options from data " +
        "you already queried (for example the matching employees or legal entities), never invent them. Do not ask when " +
        "the hub has a default rule the reader cannot reasonably mean otherwise (a running month: use the rule and say so), " +
        "and do not ask about anything you can find out with a query. The reader can always type their own answer, " +
        "so do not add an 'Other' option. Write the questions in the reader's language; `header` is a 1-2 word label.",
    inputSchema: {
        type: "object",
        properties: {
            questions: {
                type: "array",
                items: {
                    type: "object",
                    properties: {
                        id: { type: "string", description: "short stable id, e.g. employee" },
                        header: { type: "string", description: "1-2 word label" },
                        question: { type: "string" },
                        multi: { type: "boolean", description: "true when several options may be chosen" },
                        options: {
                            type: "array",
                            items: {
                                type: "object",
                                properties: { label: { type: "string" }, description: { type: "string" } },
                                required: ["label", "description"],
                                additionalProperties: false,
                            },
                        },
                    },
                    required: ["id", "header", "question", "multi", "options"],
                    additionalProperties: false,
                },
            },
        },
        required: ["questions"],
        additionalProperties: false,
    },
    strict: true,
};

const ALIAS = /\bM-[0-9A-Za-z]+(?:-[0-9a-f]{4})?\b/g;

export function checkQuestions(input: Record<string, unknown>, mask: Masker): Question[] | string {
    const list = Array.isArray(input.questions) ? (input.questions as Question[]) : [];
    if (list.length < 1 || list.length > 4) return "ask_user: give 1-4 questions.";
    const ids = new Set<string>();
    for (const q of list) {
        if (!q.id || ids.has(q.id)) return "ask_user: every question needs its own id.";
        ids.add(q.id);
        if (!q.question?.trim()) return `ask_user: question '${q.id}' is empty.`;
        if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 4) return `ask_user: question '${q.id}' needs 2-4 options.`;
        const labels = new Set(q.options.map((o) => o.label.trim()));
        if (labels.size !== q.options.length || labels.has("")) return `ask_user: options of '${q.id}' need distinct, non-empty labels.`;
        for (const text of [q.question, ...q.options.flatMap((o) => [o.label, o.description])]) {
            for (const alias of text.match(ALIAS) ?? []) {
                if (mask.enabled && !mask.byAlias.has(alias)) return `ask_user: '${alias}' is not a customer alias from your query results; build options from the data.`;
            }
        }
    }
    return list;
}

export function answersForModel(questions: Question[], answers: Record<string, QuestionAnswer>, mask: Masker): string {
    return JSON.stringify({
        answers: questions.map((q) => {
            const a = answers[q.id] ?? { selected: [] };
            const other = a.other?.trim() ? mask.text(a.other.trim()) : undefined;
            return { id: q.id, question: q.question, selected: a.selected.filter((s) => q.options.some((o) => o.label === s)), ...(other ? { other } : {}) };
        }),
    });
}

export function questionsForReader(questions: Question[], mask: Masker): Question[] {
    const open = (s: string) => mask.unmask(s);
    return questions.map((q) => ({ ...q, header: open(q.header), question: open(q.question), options: q.options.map((o) => ({ label: open(o.label), description: open(o.description) })) }));
}

export function answersFromReader(questions: Question[], shown: Question[], answers: Record<string, QuestionAnswer>): Record<string, QuestionAnswer> {
    const out: Record<string, QuestionAnswer> = {};
    questions.forEach((q, qi) => {
        const a = answers[q.id];
        if (!a) return;
        const seen = shown[qi]?.options.map((o) => o.label) ?? [];
        const selected = a.selected.map((label) => q.options[seen.indexOf(label)]?.label).filter((x): x is string => Boolean(x));
        out[q.id] = { selected, ...(a.other?.trim() ? { other: a.other.trim() } : {}) };
    });
    return out;
}

export function roundsForReader(asked: AskedRound[], mask: Masker): AskedRound[] {
    return asked.map((r) => {
        const shown = questionsForReader(r.questions, mask);
        if (!r.answers) return { questions: shown, answers: null };
        const answers: Record<string, QuestionAnswer> = {};
        r.questions.forEach((q, qi) => {
            const a = r.answers?.[q.id];
            if (!a) return;
            const selected = a.selected.map((label) => shown[qi].options[q.options.findIndex((o) => o.label === label)]?.label).filter((x): x is string => Boolean(x));
            answers[q.id] = { selected, ...(a.other ? { other: mask.unmask(a.other) } : {}) };
        });
        return { questions: shown, answers };
    });
}
