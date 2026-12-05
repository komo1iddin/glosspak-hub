import { z } from "zod";

import { clientIp, jsonError, readJson } from "@/server/core/api";
import { login, setSessionCookie } from "@/server/core/auth";
import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";

const Body = z.object({ login: z.string().min(1).max(64), password: z.string().min(1).max(256) });

export async function POST(req: Request): Promise<Response> {
    const body = Body.safeParse(await readJson(req));
    if (!body.success) return jsonError("bad_request", 400);
    const settings = loadSettings();
    const db = await getHubDb(settings.databasePath);
    const r = await login(db, settings.webSecretKey, clientIp(req, settings.webTrustProxy), body.data.login, body.data.password, undefined, { require2fa: settings.webRequire2fa });
    if (!r.ok && r.code === "second_factor") return Response.json({ step: r.step, ticket: r.ticket, key: r.key, uri: r.uri });
    if (!r.ok) return jsonError(r.code, r.status);
    await setSessionCookie(r.cookie);
    return Response.json(r.session);
}
