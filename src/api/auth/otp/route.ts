import { z } from "zod";

import { clientIp, jsonError, readJson } from "@/server/core/api";
import { completeEnroll, completeOtp, sessionFromCookie, setSessionCookie, throttle, throttleStore } from "@/server/core/auth";
import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";

const Body = z.object({ ticket: z.string().min(10).max(2000), code: z.string().min(6).max(12), enroll: z.boolean().optional() });

export async function POST(req: Request): Promise<Response> {
    const body = Body.safeParse(await readJson(req));
    if (!body.success) return jsonError("bad_request", 400);
    const settings = loadSettings();
    const db = await getHubDb(settings.databasePath);
    const ip = clientIp(req, settings.webTrustProxy);
    throttle.attach(throttleStore(db));
    const done = body.data.enroll ? completeEnroll : completeOtp;
    const r = done(db, settings.webSecretKey, ip, body.data.ticket, body.data.code, throttle);
    if (!r.ok) return jsonError(r.code, r.status);
    await setSessionCookie(r.cookie);
    return Response.json(sessionFromCookie(db, settings.webSecretKey, r.cookie)!.session);
}
