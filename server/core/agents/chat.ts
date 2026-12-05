import "server-only";

import { existsSync, readFileSync } from "node:fs";

import type { Session } from "../auth";
import type { Db } from "../db/connection";
import type { ModuleManifest } from "../registry/types";
import { one } from "../sql";
import { canSee } from "./page";
import { collectAgents } from "./runner";
import { chatPromptPath } from "./starters";

export type AgentChatScope = {
    id: string;
    views: string[];
    tools: string[];
    prompt: string;
    context: string;
};

const CONTEXT_CHARS = 8000;

function lastResult(db: Db, agent: string): string {
    const r = one<string>(
        db,
        "SELECT json_object('started_at', started_at, 'status', status, 'input', json(input), 'findings', json(findings)) FROM agent_runs WHERE agent = :a AND status IN ('ok', 'waiting') ORDER BY id DESC LIMIT 1",
        { a: agent },
    );
    if (!r) return "";
    return r.length > CONTEXT_CHARS ? `${r.slice(0, CONTEXT_CHARS)}…` : r;
}

export function agentChatScope(db: Db, s: Session, modules: readonly ModuleManifest[], id: string): AgentChatScope | null {
    const def = collectAgents(modules).find((d) => d.id === id);
    if (!def?.chat || !canSee(s, def)) return null;
    const path = chatPromptPath(id);
    if (!existsSync(path)) return null;
    return { id, views: def.chat.views, tools: def.chat.tools ?? [], prompt: readFileSync(path, "utf8").trim(), context: lastResult(db, id) };
}
