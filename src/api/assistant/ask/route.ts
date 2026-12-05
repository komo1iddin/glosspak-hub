import { readJson, withScopedSession } from "@/server/core/api";
import { startAsk } from "@/server/modules/assistant";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
    return withScopedSession(async (ctx) => startAsk(ctx, await readJson(req)));
}
