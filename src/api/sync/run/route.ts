import { jsonError, withSession } from "@/server/core/api";
import { requestRun, SyncBusyError, syncStatus } from "@/server/core/jobs";
import { canRunSync } from "@/server/modules/base";

export async function POST(): Promise<Response> {
    return withSession(({ db, settings, session }) => {
        if (!canRunSync(session.grants)) return jsonError("forbidden", 403);
        if (!settings.odata.baseUrl) return jsonError("sync_unavailable", 503);
        try {
            requestRun(db, session.login);
        } catch (exc) {
            if (exc instanceof SyncBusyError) return jsonError("sync_running", 409);
            throw exc;
        }
        return Response.json(syncStatus(db, settings), { status: 202 });
    });
}
