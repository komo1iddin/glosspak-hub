import { withScopedSession } from "@/server/core/api";
import { info } from "@/server/modules/assistant";

export async function GET(): Promise<Response> {
    return withScopedSession(({ db, session, userId }) => Response.json(info(db, session, userId)));
}
