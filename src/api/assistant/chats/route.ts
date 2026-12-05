import { withScopedSession } from "@/server/core/api";
import { ForbiddenError } from "@/server/core/errors";
import { allowed, chats } from "@/server/modules/assistant";

export async function GET(req: Request): Promise<Response> {
    return withScopedSession(({ db, session, userId }) => {
        if (!allowed(session)) throw new ForbiddenError("AI yordamchiga ruxsat yo'q");
        const agent = new URL(req.url).searchParams.get("agent");
        return Response.json(chats(db, userId, agent ? agent.slice(0, 64) : null));
    });
}
