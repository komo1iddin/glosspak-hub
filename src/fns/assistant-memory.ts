import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { resolveRequestSession } from "@/server/core/auth";
import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";
import { clearMemories, COMPANY_MAX, companyMemory, dropMemory, KEY_PERMISSION, memories, MEMORY_MAX, PERMISSION, setCompanyMemory } from "@/server/modules/assistant";

import { requireSession } from "./session";

async function me(perm: string): Promise<{ userId: number; grants: string[] }> {
  const resolved = await resolveRequestSession();
  if (!resolved || !resolved.session.grants.includes(perm)) throw redirect({ to: "/" });
  return { userId: resolved.userId, grants: resolved.session.grants };
}

const db = () => getHubDb(loadSettings().databasePath);

export const getAiMemory = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .handler(async () => {
    const u = await me(PERMISSION);
    const d = await db();
    const admin = u.grants.includes(KEY_PERMISSION);
    return { rows: memories(d, u.userId), max: MEMORY_MAX, company: admin ? companyMemory(d) : null, companyMax: COMPANY_MAX };
  });

export type AiMemoryData = Awaited<ReturnType<typeof getAiMemory>>;

export const deleteAiMemory = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ id: z.number().int().positive().nullable() }))
  .handler(async ({ data }) => {
    const u = await me(PERMISSION);
    const d = await db();
    return { ok: data.id === null ? clearMemories(d, u.userId) >= 0 : dropMemory(d, u.userId, data.id) };
  });

export const saveCompanyMemory = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ text: z.string().max(COMPANY_MAX) }))
  .handler(async ({ data }) => {
    const u = await me(KEY_PERMISSION);
    setCompanyMemory(await db(), u.userId, data.text);
    return { ok: true };
  });
