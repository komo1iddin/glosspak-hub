import "server-only";

import { createHash } from "node:crypto";

import { addUsage, emptyUsage, LLMError, systemBlock, turnText, type LLM, type Usage } from "../llm";
import { briefSchema, checkBrief, type Brief, type BriefOptions, type Finding } from "./briefCheck";

export type BriefResult = { brief: Brief | null; status: string; usage: Usage; model: string; promptHash: string;   raw?: string };

export const hashPrompt = (prompt: string) => createHash("sha256").update(prompt).digest("hex").slice(0, 16);

export function retryNote(reason: string): string {
    const [kind, ...rest] = reason.split(":");
    const what = rest.join(":");
    const why: Record<string, string> = {
        latin: `summary["uz-Cyrl"] contains the Latin-script word "${what}". Every Uzbek word and suffix must be in Cyrillic (дона, донадан, та, сўм); only codes and names copied from the input stay as they are.`,
        number: `the summary contains the number ${what}, which is not in the input. Use only numbers that appear in the input.`,
        date: `the summary contains the date ${what}, which is not in the input. Use only dates that appear in the input.`,
        ref: `items contains ${what}, which is not a code/ref pair from findings. Copy code and ref exactly from findings.`,
        action: `the item ${what} has an action outside the allowed list.`,
        lines: "a summary has more than 5 lines. Keep each summary to at most 5 short lines.",
        forbidden: `the summary mentions "${what}", which is outside this note's scope.`,
        schema: "the answer was not the required JSON object with both summaries and items.",
    };
    return `An automatic check rejected your note: ${why[kind] ?? reason} Return the full JSON again with only this fixed; keep everything else the same.`;
}

export async function makeBrief(
    llm: LLM,
    o: { prompt: string; input: Record<string, unknown>; findings: readonly Finding[] } & BriefOptions,
): Promise<BriefResult> {
    const promptHash = hashPrompt(o.prompt);
    if (!o.findings.length) return { brief: null, status: "skipped:quiet", usage: emptyUsage(), model: "", promptHash };
    const codes = [...new Set(o.findings.map((f) => f.code))];
    try {
        const first = { role: "user" as const, content: `<input>\n${JSON.stringify({ input: o.input, findings: o.findings })}\n</input>` };
        const ask = (messages: Parameters<LLM["turn"]>[0]["messages"]) => llm.turn({ system: [systemBlock(o.prompt, true)], messages, tools: [], format: briefSchema(codes, o.actions) });
        const check = (text: string) => checkBrief(text, o.input, o.findings, { allowLatin: o.allowLatin, forbidden: o.forbidden, actions: o.actions });
        let turn = await ask([first]);
        let usage = turn.usage;
        let raw = turnText(turn);
        let checked = check(raw);
        if (typeof checked === "string") {
            turn = await ask([first, { role: "assistant", content: raw }, { role: "user", content: retryNote(checked) }]);
            usage = addUsage(usage, turn.usage);
            raw = turnText(turn);
            checked = check(raw);
        }
        if (typeof checked === "string") return { brief: null, status: `rejected:${checked}`, usage, model: turn.model, promptHash, raw };
        return { brief: checked, status: "ok", usage, model: turn.model, promptHash };
    } catch (exc) {
        if (!(exc instanceof LLMError)) throw exc;
        return { brief: null, status: `skipped:${exc.code}`, usage: emptyUsage(), model: "", promptHash };
    }
}
