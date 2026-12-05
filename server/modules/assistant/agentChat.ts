import "server-only";

import type { AgentKit } from "@/server/core/agentTools";
import { agentChatScope, type AgentChatScope } from "@/server/core/agents";
import type { Session } from "@/server/core/auth";
import type { Db } from "@/server/core/db";
import { systemBlock, type SystemBlock } from "@/server/core/llm";
import type { ModuleManifest } from "@/server/core/registry";
import { one } from "@/server/core/sql";

import type { Masker } from "./mask";

export function scopedKit(kit: AgentKit, scope: AgentChatScope | null): AgentKit {
    if (!scope) return kit;
    return { views: kit.views.filter((v) => scope.views.includes(v.name)), tools: kit.tools.filter((t) => scope.tools.includes(t.name)) };
}

export function agentSystem(sys: SystemBlock[], scope: AgentChatScope | null): SystemBlock[] {
    return scope ? [...sys, systemBlock(`# Agent chat: ${scope.id}\n\n${scope.prompt}`)] : sys;
}

export function agentLine(scope: AgentChatScope | null, mask: Masker): string {
    return scope?.context ? `\n<agent_result>\n${mask.text(scope.context)}\n</agent_result>` : "";
}

export function scopeFor(db: Db, s: Session, modules: readonly ModuleManifest[], agent: string | null, chatId: number | null): AgentChatScope | null | undefined {
    const fromChat = chatId === null ? null : one<string>(db, "SELECT agent FROM assistant_chats WHERE id = :c", { c: chatId });
    const id = fromChat ?? agent;
    if (!id) return null;
    return agentChatScope(db, s, modules, id) ?? undefined;
}
