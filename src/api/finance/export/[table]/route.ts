import { jsonError, withSession } from "@/server/core/api";
import { exportFinanceView } from "@/server/modules/finance";

export async function GET(req: Request, { params }: { params: Promise<{ table: string }> }): Promise<Response> {
    return withSession(async () => {
        const { table } = await params;
        const q = new URL(req.url).searchParams;
        const v = q.get("v");
        const res = await exportFinanceView(
            table,
            { org: q.getAll("org"), dan: q.get("dan"), gacha: q.get("gacha"), sol: q.get("sol") },
            { q: q.get("q"), overdue: q.get("holat") === "overdue", view: v === "dearer" || v === "cheaper" ? v : null },
        );
        return res ?? jsonError("not_found", 404);
    });
}
