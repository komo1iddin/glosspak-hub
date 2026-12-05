import { readJson, withSession } from "@/server/core/api";
import { canSee, collectAgents, recordPick } from "@/server/core/agents";
import { load } from "@/server/core/registry";
import { z } from "zod";

const Body = z.object({ agent: z.string().min(1).max(64), starter: z.string().min(1).max(128) });

export async function POST(req: Request): Promise<Response> {
    return withSession(async ({ db, session, userId }) => {
        const body = Body.safeParse(await readJson(req));
        if (!body.success) return Response.json({ code: "bad_request" }, { status: 400 });
        const def = collectAgents(await load()).find((d) => d.id === body.data.agent);
        if (!def || !canSee(session, def)) return Response.json({ code: "agent_not_found" }, { status: 404 });
        recordPick(db, def.id, body.data.starter, userId);
        return new Response(null, { status: 204 });
    });
}
