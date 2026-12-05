import { readJson, withScopedSession } from "@/server/core/api";
import { startAnswer } from "@/server/modules/assistant";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
    return withScopedSession(async (ctx) => startAnswer(ctx, await readJson(req)));
}
