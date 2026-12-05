import { jsonError, readJson, withSession } from "@/server/core/api";
import { hasPermission } from "@/server/core/auth";
import { savePlan, type PlanCell } from "@/server/modules/analytics";
import { logHub } from "@/server/core/audit";

export async function POST(req: Request): Promise<Response> {
    return withSession(async ({ db, session, userId }) => {
        if (!hasPermission(session, "analytics.plan")) return jsonError("forbidden", 403);
        const body = (await readJson(req)) as { rows?: unknown } | null;
        if (!body || !Array.isArray(body.rows)) return jsonError("bad_request", 400);
        const cells = body.rows.map((r) => (r && typeof r === "object" ? (r as PlanCell) : ({ oy: r, org: null, summa: null } as PlanCell)));
        const saved = savePlan(db, cells, session.login);
        logHub(db, userId, "plan_save", `${cells.length} ta katak`);
        return Response.json({ saved });
    });
}
