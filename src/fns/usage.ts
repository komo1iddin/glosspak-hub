import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { findUser } from "@/server/core/auth";
import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";
import { recordUsage } from "@/server/core/usage";

import { requireSession } from "./session";

export const recordPageView = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ path: z.string().startsWith("/").max(128) }))
  .handler(async ({ data, context }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const id = findUser(db, context.session.login)?.id;
    if (id) recordUsage(db, id, "page_view", data.path);
    return { ok: true as const };
  });
