import "server-only";

import { kitFor } from "@/server/core/agentTools";
import type { Session } from "@/server/core/auth";
import type { Db } from "@/server/core/db";
import { ForbiddenError } from "@/server/core/errors";
import type { Settings } from "@/server/core/settings";

import { ReadOnlyDB, readonlyPath } from "@/server/core/readonly";

import { allowed, deps } from "./api";
import { DASHBOARD_NAME, readCanvas, REPORT_NAME, runDashboard } from "./canvas";
import { renderReport, reportResponse, runReportQueries } from "./report";
import { documentResponse, readDocument } from "./documents";
import { ownChat } from "./service";
import { FILES_PERMISSION, readOwn, saveUpload } from "./files";

type Ctx = { db: Db; settings: Settings; session: Session; userId: number };

export const canAttach = (s: Session): boolean => allowed(s) && s.grants.includes(FILES_PERMISSION);

export async function uploadFile(c: Ctx, req: Request): Promise<Response> {
    if (!canAttach(c.session)) throw new ForbiddenError("Fayl biriktirishga ruxsat yo'q");
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file === "string") return Response.json({ code: "bad_request" }, { status: 400 });
    const saved = await saveUpload(c.db, {
        databasePath: c.settings.databasePath, rules: deps.rules(), userId: c.userId, name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()),
    });
    return Response.json(saved);
}

export function serveFile(c: Ctx, id: number): Response {
    if (!allowed(c.session)) throw new ForbiddenError("AI yordamchiga ruxsat yo'q");
    const f = readOwn(c.db, c.settings.databasePath, c.userId, id);
    if (!f) return Response.json({ code: "not_found" }, { status: 404 });
    return new Response(Buffer.from(f.bytes), {
        headers: { "content-type": f.type, "cache-control": "private, max-age=86400", "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(f.name)}` },
    });
}

export async function serveDocument(c: Ctx, chatId: number, name: string, theme: "light" | "dark" = "light"): Promise<Response> {
    if (!allowed(c.session)) throw new ForbiddenError("AI yordamchiga ruxsat yo'q");
    if (DASHBOARD_NAME.test(name) || REPORT_NAME.test(name)) {
        const file = ownChat(c.db, chatId, c.userId) ? readCanvas(c.settings.databasePath, chatId, name) : null;
        if (!file) return Response.json({ code: "not_found" }, { status: 404 });
        const rules = deps.rules();
        const kit = kitFor(await deps.modules(), c.session);
        const db = new ReadOnlyDB(readonlyPath(c.settings.databasePath), kit.views.map((v) => v.name), rules.documentMaxRows, rules.queryTimeoutS * 2);
        if (file.kind === "report") return reportResponse(renderReport(file.html, { data: await runReportQueries(file.queries, db), theme, locale: c.session.locale }));
        return Response.json(await runDashboard(file.dashboard, db), { headers: { "cache-control": "private, no-store" } });
    }
    const doc = ownChat(c.db, chatId, c.userId) ? readDocument(c.settings.databasePath, chatId, name) : null;
    if (!doc) return Response.json({ code: "not_found" }, { status: 404 });
    return documentResponse(doc);
}
