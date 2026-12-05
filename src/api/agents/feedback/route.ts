import { readJson, withSession } from "@/server/core/api";
import { saveFeedback } from "@/server/core/agents";

export async function POST(req: Request): Promise<Response> {
    return withSession(async (c) => saveFeedback(c, await readJson(req)));
}
