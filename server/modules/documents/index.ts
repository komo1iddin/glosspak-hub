import "server-only";

import { nowLocal } from "@/server/core/dates";
import { errorMessage, HubError } from "@/server/core/errors";
import { recordSyncLog, type JobContext } from "@/server/core/jobs";
import type { ModuleManifest } from "@/server/core/registry";

import { entries } from "./agent";
import { digest } from "./digest";
import { metricDefs } from "./metricDefs";
import { loadRules, runDocumentsSync, type DocumentsSyncResult } from "./sync";
import { views } from "./views";

async function sync(ctx: JobContext): Promise<string[]> {
    if (!ctx.source) throw new HubError("sync qadamiga manba (source) berilmagan");
    const source = ctx.source;
    const started = nowLocal();
    let res: DocumentsSyncResult | null = null;
    let err = "";
    try {
        res = await runDocumentsSync(ctx.db, source, ctx.asOf, loadRules(), ctx.fullHistory, ctx.signal);
    } catch (exc) {
        err = errorMessage(exc);
        throw exc;
    } finally {
        if (source.documentVersions) recordSyncLog(ctx.db, `${source.name}:hujjatlar`, started, res, err);
    }
    if (!res) return ["Hujjatlar: manbada yo'q, o'tkazib yuborildi"];
    return [`Hujjatlar: ${res.months.length} oy tekshirildi, ${res.listed} ta ro'yxatda, ${res.fetched} ta olindi, ${res.removed} ta o'chirildi`];
}

export const manifest: ModuleManifest = {
    name: "documents",
    title: "1C hujjatlari",
    depends: ["base"],
    tables: ["documents_headers", "documents_lines"],
    copies: ["documents_headers", "documents_lines"],
    views: Object.keys(views()),
    viewSql: views,
    jobs: [{ name: "sync", run: sync }],
    agentTools: entries,
    metrics: metricDefs,
    digest,
};

export { documentLines, listDocuments, MAX_ROWS, salesByWeekday, type DocumentFilter, type DocumentLineRow, type DocumentRow, type WeekdayRow } from "./queries";
export { loadRules, runDocumentsSync, type DocumentsRules, type DocumentsSyncResult } from "./sync";
export * as schema from "./schema";
