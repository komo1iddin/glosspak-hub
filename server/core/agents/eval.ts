import "server-only";

import type { LLM, Usage } from "../llm";
import { parseYamlFile } from "../settings";
import { makeBrief } from "./brief";
import type { BriefOptions, Finding } from "./briefCheck";
import { agentPrompt, evalPath } from "./config";

type Pair = { code: string; ref: string };
export type EvalCase = { name: string; input: Record<string, unknown>; findings: Finding[]; must?: Pair[]; must_not?: Pair[]; max_items?: number; not_in_summary?: string[] };
export type EvalResult = { name: string; ok: boolean; problems: string[]; costUsd: number };

export function loadCases(id: string): EvalCase[] {
    const raw = (parseYamlFile(evalPath(id)) ?? {}) as { cases?: EvalCase[] };
    return (raw.cases ?? []).map((c) => ({ ...c, findings: c.findings.map((f) => ({ ...f, data: f.data ?? {} })) }));
}

export type Cost = (model: string, usage: Usage) => number;

export async function runCase(llm: LLM, prompt: string, c: EvalCase, cost: Cost, opts: BriefOptions = {}): Promise<EvalResult> {
    const r = await makeBrief(llm, { prompt, input: c.input, findings: c.findings, ...opts });
    const problems: string[] = [];
    if (!r.brief) problems.push(`izoh yo'q: ${r.status}${r.raw ? `\n      ${r.raw.slice(0, 600)}` : ""}`);
    else {
        const has = (p: Pair) => r.brief!.items.some((i) => i.code === p.code && i.ref === p.ref);
        for (const p of c.must ?? []) if (!has(p)) problems.push(`yo'q: ${p.code}/${p.ref}`);
        for (const p of c.must_not ?? []) if (has(p)) problems.push(`ortiqcha: ${p.code}/${p.ref}`);
        if (c.max_items !== undefined && r.brief.items.length > c.max_items) problems.push(`items ${r.brief.items.length} > ${c.max_items}`);
        const text = `${r.brief.summary["uz-Cyrl"]}\n${r.brief.summary.ru}`;
        for (const s of c.not_in_summary ?? []) if (text.includes(s)) problems.push(`matnda bo'lmasligi kerak: ${s}`);
    }
    return { name: c.name, ok: !problems.length, problems, costUsd: r.model ? cost(r.model, r.usage) : 0 };
}

export async function runEval(id: string, llm: LLM, cost: Cost, opts: BriefOptions = {}): Promise<EvalResult[]> {
    const prompt = agentPrompt(id);
    if (!prompt) throw new Error(`config/agents/${id}.md yo'q`);
    const out: EvalResult[] = [];
    for (const c of loadCases(id)) out.push(await runCase(llm, prompt, c, cost, opts));
    return out;
}
