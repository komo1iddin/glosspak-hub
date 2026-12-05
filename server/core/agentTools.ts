import "server-only";

import { canSeeMargin } from "./auth/margin";
import { ADMIN_GRANT } from "./auth/users";
import { HubError } from "./errors";
import type { ToolSpec } from "./llmTypes";
import { catalogue } from "./metrics/query";
import { metricTools } from "./metrics/tool";
import type { AgentTool, AgentView, ModuleManifest, ToolDocument } from "./registry/types";

export type KitTool = AgentTool & { module: string };
export type KitView = AgentView & { module: string };
export type AgentKit = { tools: KitTool[]; views: KitView[] };

export function viewNames(kit: AgentKit): string[] {
    return kit.views.map((v) => v.name);
}

export function collect(modules: readonly ModuleManifest[], perms: Iterable<string> = []): AgentKit {
    const allowed = new Set(perms);
    const tools: KitTool[] = [];
    const views: KitView[] = [];
    const seen = new Set<string>();
    for (const m of modules) {
        for (const e of m.agentTools?.() ?? []) {
            if (e.kind === "view" && !(m.views ?? []).includes(e.name)) {
                throw new HubError(`'${m.name}' moduli o'zining emas view'ini beradi: ${e.name}`, "agent_tools");
            }
            if (seen.has(e.name)) throw new HubError(`agentTools: '${e.name}' nomi ikki marta berilgan`, "agent_tools");
            seen.add(e.name);
            if (e.permission && !allowed.has(e.permission)) continue;
            if (e.kind === "tool") tools.push({ ...e, module: m.name });
            else views.push({ ...e, module: m.name });
        }
    }
    for (const t of metricTools(catalogue(modules))) {
        if (seen.has(t.name)) throw new HubError(`agentTools: '${t.name}' nomi ikki marta berilgan`, "agent_tools");
        tools.push({ ...t, module: "core" });
    }
    return { tools, views };
}

export function kitFor(modules: readonly ModuleManifest[], user: { grants: readonly string[]; scope: string | null }): AgentKit {
    const kit = collect(modules, user.grants);
    if (user.scope !== null) return { tools: kit.tools.filter((t) => t.module === "core"), views: [] };
    if (!user.grants.includes(ADMIN_GRANT) || !canSeeMargin(user.grants)) return { tools: kit.tools, views: [] };
    return kit;
}

export function isToolDocument(v: unknown): v is ToolDocument {
    return !!v && typeof v === "object" && (v as { kind?: unknown }).kind === "document" && (v as { bytes?: unknown }).bytes instanceof Uint8Array;
}

export function toolSpec(t: AgentTool): ToolSpec {
    return { name: t.name, description: t.description, inputSchema: t.parameters, strict: true };
}
