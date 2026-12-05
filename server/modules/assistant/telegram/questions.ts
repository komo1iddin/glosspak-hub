import "server-only";

import { randomBytes } from "node:crypto";

import type { Translate } from "@/server/core/i18n";

import type { Question, QuestionAnswer } from "../schema";
import type { Keyboard } from "./botApi";
import { escapeHtml } from "./format";
import { say } from "./reply";

export type Pending = {
    token: string;
    answerId: number;
    messageId: number;
    questions: Question[];
    index: number;
    answers: Record<string, QuestionAnswer>;
    picked: Set<number>;
};

export function newPending(answerId: number, messageId: number, questions: Question[]): Pending {
    return { token: randomBytes(3).toString("hex"), answerId, messageId, questions, index: 0, answers: {}, picked: new Set() };
}

const LABEL_MAX = 60;
const cut = (s: string) => (s.length > LABEL_MAX ? `${s.slice(0, LABEL_MAX - 1)}…` : s);

export function questionView(p: Pending, t: Translate): { html: string; keyboard: Keyboard } {
    const q = p.questions[p.index];
    const counter = p.questions.length > 1 ? ` (${p.index + 1}/${p.questions.length})` : "";
    const options = q.options.map((o) => `• <b>${escapeHtml(o.label)}</b>${o.description ? `: ${escapeHtml(o.description)}` : ""}`);
    const html = [`<b>${escapeHtml(q.header)}</b>${counter}`, escapeHtml(q.question), options.join("\n"), `<i>${escapeHtml(say(t, q.multi ? "questionHintMulti" : "questionHint"))}</i>`].join("\n\n");
    const keyboard: Keyboard = q.options.map((o, i) => [{ text: `${q.multi && p.picked.has(i) ? "✓ " : ""}${cut(o.label)}`, data: `q:${p.token}:${p.index}:${i}` }]);
    if (q.multi) keyboard.push([{ text: say(t, "questionDone"), data: `q:${p.token}:${p.index}:done` }]);
    return { html, keyboard };
}

export type Pick = { token: string; index: number; option: number | "done" };

export function parsePick(data: string): Pick | null {
    const m = data.match(/^q:([0-9a-f]{6}):(\d+):(\d+|done)$/);
    return m ? { token: m[1], index: Number(m[2]), option: m[3] === "done" ? "done" : Number(m[3]) } : null;
}

export function applyPick(p: Pending, pick: Pick): "answered" | "toggled" | null {
    const q = p.questions[p.index];
    if (pick.token !== p.token || pick.index !== p.index || !q) return null;
    if (pick.option === "done") {
        if (!q.multi || !p.picked.size) return null;
        return answer(p, { selected: [...p.picked].sort((a, b) => a - b).map((i) => q.options[i].label) });
    }
    if (!q.options[pick.option]) return null;
    if (!q.multi) return answer(p, { selected: [q.options[pick.option].label] });
    if (p.picked.has(pick.option)) p.picked.delete(pick.option);
    else p.picked.add(pick.option);
    return "toggled";
}

export function applyText(p: Pending, text: string): "answered" {
    const q = p.questions[p.index];
    return answer(p, { selected: q.multi ? [...p.picked].sort((a, b) => a - b).map((i) => q.options[i].label) : [], other: text });
}

function answer(p: Pending, a: QuestionAnswer): "answered" {
    p.answers[p.questions[p.index].id] = a;
    p.index += 1;
    p.picked = new Set();
    return "answered";
}

export const finished = (p: Pending): boolean => p.index >= p.questions.length;

export function answeredView(q: Question, a: QuestionAnswer): string {
    const chosen = [...a.selected, ...(a.other ? [a.other] : [])].join(", ");
    return `<b>${escapeHtml(q.header)}</b>\n${escapeHtml(q.question)}\n\n→ ${escapeHtml(chosen)}`;
}
