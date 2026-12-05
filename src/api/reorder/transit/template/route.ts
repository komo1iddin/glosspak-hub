import { withSession } from "@/server/core/api";
import { today } from "@/server/core/dates";
import { XLSX } from "@/server/core/xlsx";
import { templateFilename, transitTemplate } from "@/server/modules/reorder";

export async function GET(): Promise<Response> {
    return withSession(async ({ db, session }) => {
        const body = await transitTemplate(db, session.locale);
        return new Response(new Uint8Array(body), {
            headers: { "Content-Type": XLSX, "Content-Disposition": `attachment; filename="${templateFilename(today())}"` },
        });
    });
}
