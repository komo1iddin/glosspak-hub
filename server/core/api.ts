import "server-only";

import { isPortalOnly, refreshSessionCookie, resolveRequestSession, type Session } from "./auth";
import { getHubDb } from "./db";
import type { Db } from "./db/connection";
import { httpStatus, HubError } from "./errors";
import { loadSettings, type Settings } from "./settings";

export type ApiContext = { session: Session; userId: number; db: Db; settings: Settings };

export function jsonError(code: string, status: number, params: Record<string, unknown> = {}): Response {
    return Response.json({ code, ...params }, { status });
}

export async function withSession(handler: (ctx: ApiContext) => Promise<Response> | Response, allowScoped = false): Promise<Response> {
    const resolved = await resolveRequestSession();
    if (!resolved) return jsonError("unauthorized", 401);
    if (isPortalOnly(resolved.session.grants)) return jsonError("forbidden", 403);
    if (resolved.session.scope !== null && !allowScoped) return jsonError("forbidden", 403, { scope: "own_customers" });
    await refreshSessionCookie(resolved);
    const settings = loadSettings();
    try {
        return await handler({ session: resolved.session, userId: resolved.userId, db: await getHubDb(settings.databasePath), settings });
    } catch (exc) {
        if (exc instanceof HubError) return jsonError(exc.code, httpStatus(exc), exc.params);
        throw exc;
    }
}

export function withScopedSession(handler: (ctx: ApiContext) => Promise<Response> | Response): Promise<Response> {
    return withSession(handler, true);
}

export const UNKNOWN_IP = "-";

export function clientIp(req: Request, trustProxy: boolean): string {
    if (!trustProxy) return UNKNOWN_IP;
    const last = req.headers.get("x-forwarded-for")?.split(",").map((s) => s.trim()).filter(Boolean).pop();
    return last || UNKNOWN_IP;
}

export async function readJson(req: Request): Promise<unknown> {
    try {
        return await req.json();
    } catch {
        return null;
    }
}
