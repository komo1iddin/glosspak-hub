import { jsonError, withSession } from "@/server/core/api";
import { hasPermission } from "@/server/core/auth";
import {
    applyTransit,
    loadRules,
    parsedByStage,
    parsedProducts,
    parsedTotal,
    parseTransit,
    rerunLatest,
    TRANSIT_PERMISSION,
} from "@/server/modules/reorder";

const MAX_UPLOAD = 5 * 1024 * 1024;
const TRUE = new Set(["1", "true", "yes", "on"]);

export async function POST(req: Request): Promise<Response> {
    return withSession(async ({ db, settings, session }) => {
        const params = new URL(req.url).searchParams;
        const dryRun = TRUE.has((params.get("dry_run") ?? "").toLowerCase());
        if (!dryRun && !hasPermission(session, TRANSIT_PERMISSION)) return jsonError("forbidden", 403);
        const data = new Uint8Array(await req.arrayBuffer());
        if (!data.length) return jsonError("transit_empty", 400);
        if (data.length > MAX_UPLOAD) return jsonError("transit_too_large", 413);
        const parsed = await parseTransit(db, data);
        const out: Record<string, unknown> = {
            lines: parsed.lines.map(({ code, name, stage, qty, eta, note }) => ({ code, name, stage, qty, eta, note })),
            unmatched: parsed.unmatched,
            products: parsedProducts(parsed),
            total: parsedTotal(parsed),
            byStage: parsedByStage(parsed),
        };
        if (dryRun) return Response.json(out);
        const imp = applyTransit(db, parsed, params.get("name") || "fayl.xlsx", session.login);
        const r = await rerunLatest(db, loadRules(), settings.reportsDir);
        return Response.json({ ...out, importId: imp.id, ...(r.recalculated ? r : { recalculated: false, reason: r.reason }) });
    });
}
