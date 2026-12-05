import { jsonError, withSession } from "@/server/core/api";
import { canSeeMargin, hasPermission, isMarginKey, type Locale } from "@/server/core/auth";
import { translator } from "@/server/core/i18n";
import { localizeNames } from "@/server/core/names";
import { xlsxResponse, type Col } from "@/server/core/xlsx";
import { employeeList, exportTable, resolveFilters, type ExportTable } from "@/server/modules/analytics";
import { getOverdueByCustomer, getReceivables } from "@/server/modules/finance";

export async function GET(req: Request, { params }: { params: Promise<{ page: string; table: string }> }): Promise<Response> {
    return withSession(async ({ db, session }) => {
        const { page, table } = await params;
        const margin = canSeeMargin(session.grants);
        if (!margin && table === "low_margin") return jsonError("forbidden", 403);
        const q = new URL(req.url).searchParams;
        const f = resolveFilters(db, { org: q.getAll("org"), dan: q.get("dan"), gacha: q.get("gacha"), tkat: q.get("tkat"), tkod: q.get("tkod"), sol: q.get("sol") });
        const drill = { xodim: q.get("xodim"), mijoz: q.get("mijoz"), guruh: q.get("guruh"), bolim: q.get("bolim"), kod: q.get("kod") };
        const out = exportTable(db, session.locale, page, table, f, {
            kategoriya: q.get("kategoriya"), q: q.get("q"), status: q.get("status"), drill, view: q.get("v"),
            xodim: q.get("xodim"), asos: q.get("asos"), mijoz: q.get("mijoz"), yil: q.get("yil"), sinf: q.get("sinf"),
        });
        if (!out) return jsonError("not_found", 404);
        const res = hasPermission(session, "finance") ? await withDebt(out, `${page}/${table}`, session.locale, q.getAll("org"), () => employeeList(db, f, q.get("asos") === "xodim" ? "xodim" : "masul").egalari) : out;
        const cols = margin ? res.cols : res.cols.filter(([key]) => !isMarginKey(key));
        return xlsxResponse(res.stem, res.title, cols, localizeNames(res.rows, session.locale));
    });
}

async function withDebt(out: ExportTable, id: string, locale: Locale, org: string[], owners: () => Record<string, string>): Promise<ExportTable> {
    const t = translator(locale);
    const col = (key: string): Col => [key, t(`modules.analytics.export.col.${key}`), "money"];
    if (id === "customers/rows") {
        const debt = new Map((await getReceivables({ org })).rows.map((r) => [r.key, r]));
        return {
            ...out,
            cols: [...out.cols, col("qarz"), col("muddatiOtgan")],
            rows: out.rows.map((r) => ({ ...r, qarz: debt.get(String(r.key))?.qarz ?? null, muddatiOtgan: debt.get(String(r.key))?.muddatiOtgan ?? null })),
        };
    }
    if (id === "employees/rows" || id === "employees/customers") {
        const overdue = await getOverdueByCustomer({ org });
        let of: (r: Record<string, unknown>) => number | null = (r) => overdue[String(r.key)] ?? null;
        if (id === "employees/rows") {
            const sum = new Map<string, number>();
            for (const [customer, employee] of Object.entries(owners())) if (overdue[customer]) sum.set(employee, (sum.get(employee) ?? 0) + overdue[customer]);
            of = (r) => sum.get(String(r.key)) ?? null;
        }
        return { ...out, cols: [...out.cols, col("muddatiOtgan")], rows: out.rows.map((r) => ({ ...r, muddatiOtgan: of(r) })) };
    }
    return out;
}
