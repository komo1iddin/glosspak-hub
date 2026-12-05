import { withScopedSession } from "@/server/core/api";
import { syncStatus } from "@/server/core/jobs";
import { canRunSync } from "@/server/modules/base";

export async function GET(): Promise<Response> {
    return withScopedSession(({ db, settings, session }) => Response.json({ ...syncStatus(db, settings), canRun: canRunSync(session.grants) }));
}
