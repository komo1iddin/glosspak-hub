import { readJson, withScopedSession } from "@/server/core/api";
import { feedback } from "@/server/modules/assistant";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
    return withScopedSession(async ({ db, session, userId }) => feedback(db, session, userId, await readJson(req)));
}
