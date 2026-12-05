import { withSession } from "@/server/core/api";
import { translator } from "@/server/core/i18n";
import { syncLogRows } from "@/server/core/syncLog";
import { xlsxResponse, type Col } from "@/server/core/xlsx";

export async function GET(): Promise<Response> {
    return withSession(async ({ db, session }) => {
        const tr = translator(session.locale);
        const cols: Col[] = (["id", "startedAt", "finishedAt", "source", "status", "error"] as const).map((k) => [
            k,
            tr(`settings.export.col.${k}`),
            k === "id" ? "int" : "text",
        ]);
        const rows = syncLogRows(db).map((r) => ({ ...r, status: tr(`settings.export.status.${r.status === "ok" ? "ok" : "error"}`) }));
        return xlsxResponse("status_sync_log", tr("settings.export.sheet"), cols, rows);
    });
}
