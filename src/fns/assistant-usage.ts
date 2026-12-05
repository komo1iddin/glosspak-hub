import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";
import { badAnswers, evalDraft, KEY_PERMISSION } from "@/server/modules/assistant";

import { requireSession } from "./session";

type Ctx = { session: { grants: string[] } };
const guard = (c: Ctx) => {
  if (!c.session.grants.includes(KEY_PERMISSION)) throw redirect({ to: "/" });
};

export const getBadAnswers = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .handler(async ({ context }) => {
    guard(context);
    const db = await getHubDb(loadSettings().databasePath);
    const rows = badAnswers(db, { days: 30 });
    return { rows, draft: evalDraft(rows) };
  });

export type BadAnswersData = Awaited<ReturnType<typeof getBadAnswers>>;
