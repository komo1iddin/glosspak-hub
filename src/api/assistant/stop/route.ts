import { readJson, withScopedSession } from "@/server/core/api";
import { stopAnswer } from "@/server/modules/assistant";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
    return withScopedSession(async ({ db, session, userId }) => stopAnswer(db, session, userId, await readJson(req)));
}
