import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import { HubError } from "../errors";

export const SESSION_COOKIE = "glosspak_session";
export const SESSION_HOURS = 12;
export const REFRESH_AFTER_MS = 60 * 60_000;

export type SessionPayload = {
    uid: number;
    pv: string;
    iat: number;
    exp: number;
};

export function checkSecret(secret: string): string {
    if (secret.length < 32) throw new HubError("WEB_SECRET_KEY kamida 32 belgi bo'lishi kerak (.env.example'ga qarang)", "config");
    return secret;
}

function mac(secret: string, body: string): string {
    return createHmac("sha256", secret).update(body).digest("base64url");
}

export function signSession(secret: string, uid: number, pv: string, now = Date.now()): string {
    const payload: SessionPayload = { uid, pv, iat: now, exp: now + SESSION_HOURS * 3_600_000 };
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    return `${body}.${mac(checkSecret(secret), body)}`;
}

export function verifySession(secret: string, value: string | undefined | null, now = Date.now()): SessionPayload | null {
    if (!value) return null;
    const [body, sig, extra] = value.split(".");
    if (!body || !sig || extra !== undefined) return null;
    const want = Buffer.from(mac(checkSecret(secret), body));
    const got = Buffer.from(sig);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    try {
        const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
        if (typeof p.uid !== "number" || typeof p.pv !== "string" || typeof p.exp !== "number" || p.exp <= now) return null;
        return p;
    } catch {
        return null;
    }
}

export function cookieOptions(httpsOnly: boolean) {
    return { httpOnly: true, sameSite: "strict" as const, secure: httpsOnly, path: "/", maxAge: SESSION_HOURS * 3600 };
}
