import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";
import { activityFeed, resolveFilters } from "@/server/modules/analytics";

import { contextSearchSchema } from "@/lib/context-search";
import { requireSession } from "./session";

export const activitySearchSchema = contextSearchSchema.extend({
  dim: z.enum(["customer", "product", "employee"]),
  key: z.string().min(1).max(200),
  asos: z.literal("xodim").optional().catch(undefined),
});

export const getActivity = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(activitySearchSchema)
  .handler(async ({ data }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const f = resolveFilters(db, { org: data.org });
    return activityFeed(db, data.dim, data.key, f, { months: 6, basis: data.asos === "xodim" ? "xodim" : "masul" });
  });

export type ActivityData = Awaited<ReturnType<typeof getActivity>>;
