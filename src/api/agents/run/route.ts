import { readJson, withSession } from "@/server/core/api";
import { startRun } from "@/server/core/agents";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
    return withSession(async (c) => startRun(c, await readJson(req)));
}
