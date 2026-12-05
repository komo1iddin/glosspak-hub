import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { agentStarters, agentsFor, collectAgents } from "@/server/core/agents";
import { getHubDb } from "@/server/core/db";
import { load } from "@/server/core/registry";
import { loadSettings } from "@/server/core/settings";

import { requireSession } from "./session";

export const getAgentsPage = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .handler(async ({ context }) => {
    const db = await getHubDb(loadSettings().databasePath);
    return { agents: agentsFor(db, context.session, await load()) };
  });

export const getAgentPage = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(z.string().min(1).max(64))
  .handler(async ({ data, context }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const modules = await load();
    const agent = agentsFor(db, context.session, modules).find((a) => a.id === data);
    const def = collectAgents(modules).find((d) => d.id === data);
    if (!agent || !def) return null;
    return { agent, chat: Boolean(def.chat), ...agentStarters(db, context.session, def) };
  });
