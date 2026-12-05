import { readJson, withScopedSession } from "@/server/core/api";
import { testKey } from "@/server/modules/assistant";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
    return withScopedSession(async ({ session }) => Response.json(await testKey(session, await readJson(req))));
}
