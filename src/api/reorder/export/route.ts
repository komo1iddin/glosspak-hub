import { withSession } from "@/server/core/api";
import { translator } from "@/server/core/i18n";
import { xlsxResponse } from "@/server/core/xlsx";
import { exportColumns, exportRows, NS, orderLines, STATUSES, type Status } from "@/server/modules/reorder";

export async function GET(req: Request): Promise<Response> {
    return withSession(({ db, session }) => {
        const params = new URL(req.url).searchParams;
        const s = params.get("status");
        const status = (STATUSES as readonly string[]).includes(s ?? "") ? (s as Status) : null;
        const t = translator(session.locale);
        const lines = orderLines(db, { status, q: params.get("q") });
        return xlsxResponse("koala_rows", t(`${NS}.export.title`), exportColumns(t), exportRows(t, lines));
    });
}
