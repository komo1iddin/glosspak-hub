import { jsonError, withSession } from "@/server/core/api";
import { cancelPending, syncStatus } from "@/server/core/jobs";
import { canRunSync } from "@/server/modules/base";

export async function POST(): Promise<Response> {
    return withSession(({ db, settings, session }) => {
        if (!canRunSync(session.grants)) return jsonError("forbidden", 403);
        if (!cancelPending(db)) return jsonError("not_pending", 409);
        return Response.json(syncStatus(db, settings));
    });
}
