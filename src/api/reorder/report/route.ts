import { jsonError, withSession } from "@/server/core/api";
import { XLSX } from "@/server/core/xlsx";
import { latestReport } from "@/server/modules/reorder";

export async function GET(): Promise<Response> {
    return withSession(async ({ db, session }) => {
        const report = await latestReport(db, session.locale);
        if (!report) return jsonError("no_run", 404);
        return new Response(new Uint8Array(report.body), {
            headers: { "Content-Type": XLSX, "Content-Disposition": `attachment; filename="${report.filename}"` },
        });
    });
}
