import "server-only";

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { Locale, Session } from "../auth";
import { hasPermission } from "../auth";
import { nowLocal } from "../dates";
import type { Db } from "../db/connection";
import { HubError } from "../errors";
import { translator } from "../i18n";
import type { AgentDef, AgentFinding } from "../registry/types";
import { configDir, parseYamlFile } from "../settings";
import { exec, one, rows } from "../sql";

const LOCALES = ["uz-Cyrl", "ru"] as const;
type Text = Record<Locale, string>;

export type StarterDef = { id: string; category: string; permission: string | null; title: Text; description: Text; prompt: Text; checkSql: string | null; tolerance: number };
export type DynamicDef = { template: string; checkSql: string | null; tolerance: number; sampleSql: string | null };
export type StarterFile = { categories: { id: string; label: Text }[]; starters: StarterDef[]; dynamic: DynamicDef[] };
export type StarterCard = { id: string; category: string; title: string; description: string; prompt: string };

export const MIN_STARTERS = 6;
const POPULAR_DAYS = 90;
const POPULAR_MIN = 20;
const DYNAMIC_MAX = 3;
export const RESULT_CATEGORY = "result";

export const startersPath = (id: string, dir = configDir()) => join(dir, "agents", `${id}.starters.yaml`);
export const startersEvalPath = (id: string, dir = configDir()) => join(dir, "agents", `${id}.starters.eval.json`);
export const chatPromptPath = (id: string, dir = configDir()) => join(dir, "agents", `${id}.chat.md`);

export const textHash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12);

function text(v: unknown, where: string): Text {
    const o = (v ?? {}) as Record<string, unknown>;
    for (const l of LOCALES) if (typeof o[l] !== "string" || !String(o[l]).trim()) throw new HubError(`${where}: ${l} matni yo'q`, "config");
    return { "uz-Cyrl": String(o["uz-Cyrl"]).trim(), ru: String(o.ru).trim() };
}

export function loadStarters(id: string, dir = configDir()): StarterFile | null {
    const path = startersPath(id, dir);
    if (!existsSync(path)) return null;
    const raw = (parseYamlFile(path) ?? {}) as { categories?: unknown[]; starters?: unknown[]; dynamic?: unknown[] };
    const name = `${id}.starters.yaml`;
    const categories = (raw.categories ?? []).map((c, i) => {
        const o = c as Record<string, unknown>;
        return { id: String(o.id ?? ""), label: text(o.label, `${name}: categories[${i}]`) };
    });
    const ids = new Set<string>();
    const starters = (raw.starters ?? []).map((s, i): StarterDef => {
        const o = s as Record<string, unknown>;
        const sid = String(o.id ?? "");
        if (!sid || ids.has(sid)) throw new HubError(`${name}: starters[${i}] id bo'sh yoki takror`, "config");
        ids.add(sid);
        if (!categories.some((c) => c.id === o.category)) throw new HubError(`${name}: ${sid}: kategoriya '${String(o.category)}' yo'q`, "config");
        return {
            id: sid, category: String(o.category), permission: typeof o.permission === "string" ? o.permission : null,
            title: text(o.title, `${name}: ${sid}.title`), description: text(o.description, `${name}: ${sid}.description`), prompt: text(o.prompt, `${name}: ${sid}.prompt`),
            checkSql: typeof o.check_sql === "string" ? o.check_sql : null, tolerance: typeof o.tolerance === "number" ? o.tolerance : 0.01,
        };
    });
    const used = new Set(starters.map((s) => s.category));
    if (starters.length < MIN_STARTERS || used.size < 2 || used.size > 3) throw new HubError(`${name}: kamida ${MIN_STARTERS} ta savol, 2–3 kategoriyada kerak (ADR 0016 §3)`, "config");
    const dynamic = (raw.dynamic ?? []).map((d) => {
        const o = d as Record<string, unknown>;
        return {
            template: String(o.template ?? ""), checkSql: typeof o.check_sql === "string" ? o.check_sql : null, tolerance: typeof o.tolerance === "number" ? o.tolerance : 0.01,
            sampleSql: typeof o.sample_sql === "string" ? o.sample_sql : null,
        };
    });
    return { categories, starters, dynamic };
}

export function passedStarters(id: string, dir = configDir()): Record<string, string> {
    const path = startersEvalPath(id, dir);
    if (!existsSync(path)) return {};
    const raw = JSON.parse(readFileSync(path, "utf8")) as { passed?: Record<string, { hash: string }> };
    return Object.fromEntries(Object.entries(raw.passed ?? {}).map(([k, v]) => [k, v.hash]));
}

export function lastFindings(db: Db, agent: string): AgentFinding[] {
    const raw = one<string>(db, "SELECT findings FROM agent_runs WHERE agent = :a AND status IN ('ok', 'waiting') AND findings IS NOT NULL ORDER BY id DESC LIMIT 1", { a: agent });
    return raw ? (JSON.parse(raw) as AgentFinding[]) : [];
}

export function dynamicPrompt(template: string, locale: Locale = "uz-Cyrl", values: Record<string, string> = { name: "{name}", code: "{code}" }): string {
    return translator(locale)(`agents.dyn.${template}.prompt`, values);
}

export function recordPick(db: Db, agent: string, starter: string, userId: number | null, now = new Date()): void {
    exec(db, "INSERT INTO agent_starter_picks (agent, starter, user_id, picked_at) VALUES (:a, :s, :u, :n)", { a: agent, s: starter.slice(0, 128), u: userId, n: nowLocal(now) });
}

function popularity(db: Db, agent: string, now: Date): Map<string, number> {
    const since = nowLocal(new Date(now.getTime() - POPULAR_DAYS * 86_400_000));
    const counts = rows<{ starter: string; n: number }>(db, "SELECT starter, COUNT(*) AS n FROM agent_starter_picks WHERE agent = :a AND picked_at >= :s GROUP BY starter", { a: agent, s: since });
    const total = counts.reduce((s, c) => s + c.n, 0);
    return total > POPULAR_MIN ? new Map(counts.map((c) => [c.starter, c.n])) : new Map();
}

export function agentStarters(db: Db, s: Session, def: AgentDef, o: { now?: Date; file?: StarterFile | null; passed?: Record<string, string> } = {}): { categories: { id: string; label: string }[]; starters: StarterCard[]; withheld: number } {
    const file = o.file === undefined ? loadStarters(def.id) : o.file;
    if (!file || !def.chat) return { categories: [], starters: [], withheld: 0 };
    const passed = o.passed ?? passedStarters(def.id);
    const t = translator(s.locale);
    const l = s.locale;
    let withheld = 0;
    const dynamic: StarterCard[] = [];
    for (const d of (def.chat.dynamic?.(lastFindings(db, def.id), db) ?? []).slice(0, DYNAMIC_MAX)) {
        if (passed[`dyn:${d.template}`] !== textHash(dynamicPrompt(d.template))) {
            withheld++;
            continue;
        }
        const k = `agents.dyn.${d.template}`;
        dynamic.push({ id: `dyn:${d.template}:${d.values.code ?? ""}`, category: RESULT_CATEGORY, title: t(`${k}.title`, d.values), description: t(`${k}.description`, d.values), prompt: t(`${k}.prompt`, d.values) });
    }
    const pop = popularity(db, def.id, o.now ?? new Date());
    const fixed = file.starters
        .filter((x) => !x.permission || hasPermission(s, x.permission))
        .filter((x) => {
            const ok = passed[x.id] === textHash(x.prompt["uz-Cyrl"]);
            if (!ok) withheld++;
            return ok;
        })
        .map((x, i) => ({ x, i, n: pop.get(x.id) ?? 0 }))
        .sort((a, b) => b.n - a.n || a.i - b.i)
        .map(({ x }) => ({ id: x.id, category: x.category, title: x.title[l], description: x.description[l], prompt: x.prompt[l] }));
    const categories = [
        ...(dynamic.length ? [{ id: RESULT_CATEGORY, label: t("agents.category.result") }] : []),
        ...file.categories.filter((c) => fixed.some((x) => x.category === c.id)).map((c) => ({ id: c.id, label: c.label[l] })),
    ];
    return { categories, starters: [...dynamic, ...fixed], withheld };
}

export type AskedQuestion = { text: string; count: number; last: string };

export function askedQuestions(db: Db, agent: string, o: { now?: Date; limit?: number; file?: StarterFile | null } = {}): AskedQuestion[] {
    const file = o.file === undefined ? loadStarters(agent) : o.file;
    const fold = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
    const cards = new Set((file?.starters ?? []).flatMap((s) => [fold(s.prompt["uz-Cyrl"]), fold(s.prompt.ru)]));
    const SLOT = "@@slot@@";
    const templates = (file?.dynamic ?? []).flatMap((d) =>
        LOCALES.map((l) => {
            const marked = fold(dynamicPrompt(d.template, l, { name: SLOT, code: SLOT }));
            const escaped = marked.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            return new RegExp(`^${escaped.split(SLOT).join(".+")}$`, "u");
        }),
    );
    const since = nowLocal(new Date((o.now ?? new Date()).getTime() - POPULAR_DAYS * 86_400_000));
    const asked = rows<{ text: string; created_at: string }>(
        db,
        `SELECT m.text, m.created_at FROM assistant_messages m JOIN assistant_chats c ON c.id = m.chat_id
          WHERE c.agent = :a AND c.user_id IS NOT NULL AND m.role = 'user' AND m.superseded_at IS NULL AND m.created_at >= :s`,
        { a: agent, s: since },
    );
    const by = new Map<string, AskedQuestion>();
    for (const q of asked) {
        const k = fold(q.text);
        if (!k || cards.has(k) || templates.some((r) => r.test(k))) continue;
        const cur = by.get(k);
        if (cur) {
            cur.count++;
            if (q.created_at > cur.last) cur.last = q.created_at;
        } else by.set(k, { text: q.text.trim(), count: 1, last: q.created_at });
    }
    return [...by.values()].sort((a, b) => b.count - a.count || b.last.localeCompare(a.last)).slice(0, o.limit ?? 30);
}
