import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { logHub } from "../audit";
import type { Db } from "../db/connection";
import { exec, rows } from "../sql";
import { checkSecret, signSession } from "./cookie";
import { sessionStamp } from "./password";
import type { LoginThrottle } from "./throttle";
import { newTotpSecret, openSecret, otpauthUri, sealSecret, verifyTotp } from "./totp";
import { touchLogin, userById, type UserRow } from "./users";

export const TICKET_MS = 5 * 60_000;
export const ISSUER = "Glosspak Hub";

type Ticket = { uid: number; pv: string; kind: "otp" | "enroll"; exp: number; sealed?: string };

const ticketKey = (secret: string) => createHash("sha256").update(`hub-2fa-ticket:${checkSecret(secret)}`).digest();
const mac = (secret: string, body: string) => createHmac("sha256", ticketKey(secret)).update(body).digest("base64url");

export function signTicket(secret: string, t: Omit<Ticket, "exp">, now = Date.now()): string {
    const body = Buffer.from(JSON.stringify({ ...t, exp: now + TICKET_MS })).toString("base64url");
    return `${body}.${mac(secret, body)}`;
}

export function readTicket(secret: string, value: string, now = Date.now()): Ticket | null {
    const [body, sig, extra] = value.split(".");
    if (!body || !sig || extra !== undefined) return null;
    const want = Buffer.from(mac(secret, body));
    const got = Buffer.from(sig);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    try {
        const t = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Ticket;
        return typeof t.uid === "number" && typeof t.pv === "string" && (t.kind === "otp" || t.kind === "enroll") && t.exp > now ? t : null;
    } catch {
        return null;
    }
}

type TotpRow = { totp_secret: string | null; totp_last_step: number | null };
const totpOf = (db: Db, uid: number): TotpRow => rows<TotpRow>(db, "SELECT totp_secret, totp_last_step FROM users WHERE id = :id", { id: uid })[0] ?? { totp_secret: null, totp_last_step: null };

export const hasTotp = (db: Db, uid: number) => Boolean(totpOf(db, uid).totp_secret);

export function enrollment(secret: string, user: Pick<UserRow, "id" | "username" | "password_hash">, now = Date.now()) {
    const key = newTotpSecret();
    return { key, uri: otpauthUri(ISSUER, user.username, key), ticket: signTicket(secret, { uid: user.id, pv: sessionStamp(user.password_hash), kind: "enroll", sealed: sealSecret(secret, key) }, now) };
}

export type SecondStep =
    | { ok: true; cookie: string; uid: number }
    | { ok: false; status: 400 | 401 | 429; code: "invalid_ticket" | "invalid_code" | "too_many_attempts" };

function finish(db: Db, secret: string, u: UserRow, ip: string, t: LoginThrottle, action: string): SecondStep {
    t.reset(ip, u.username);
    touchLogin(db, u.id);
    logHub(db, u.id, action, ip);
    return { ok: true, cookie: signSession(secret, u.id, sessionStamp(u.password_hash)), uid: u.id };
}

function holder(db: Db, secret: string, ticket: string, kind: Ticket["kind"], ip: string, t: LoginThrottle, now: number): { u: UserRow; tk: Ticket } | Exclude<SecondStep, { ok: true }> {
    const tk = readTicket(secret, ticket, now);
    const u = tk && tk.kind === kind ? userById(db, tk.uid) : null;
    if (!tk || !u || !u.is_active || sessionStamp(u.password_hash) !== tk.pv) return { ok: false, status: 400, code: "invalid_ticket" };
    if (t.blocked(ip, u.username)) return { ok: false, status: 429, code: "too_many_attempts" };
    return { u, tk };
}

export function completeOtp(db: Db, secret: string, ip: string, ticket: string, code: string, t: LoginThrottle, now = Date.now()): SecondStep {
    const h = holder(db, secret, ticket, "otp", ip, t, now);
    if ("ok" in h) return h;
    const row = totpOf(db, h.u.id);
    const key = row.totp_secret ? openSecret(secret, row.totp_secret) : null;
    const step = key ? verifyTotp(key, code, now, row.totp_last_step) : null;
    if (step === null) {
        t.failed(ip, h.u.username);
        logHub(db, h.u.id, "login_2fa_failed", ip);
        return { ok: false, status: 401, code: "invalid_code" };
    }
    exec(db, "UPDATE users SET totp_last_step = :s WHERE id = :id", { s: step, id: h.u.id });
    return finish(db, secret, h.u, ip, t, "login");
}

export function completeEnroll(db: Db, secret: string, ip: string, ticket: string, code: string, t: LoginThrottle, now = Date.now()): SecondStep {
    const h = holder(db, secret, ticket, "enroll", ip, t, now);
    if ("ok" in h) return h;
    const key = h.tk.sealed ? openSecret(secret, h.tk.sealed) : null;
    const step = key ? verifyTotp(key, code, now) : null;
    if (!key || step === null) {
        t.failed(ip, h.u.username);
        return { ok: false, status: 401, code: "invalid_code" };
    }
    exec(db, "UPDATE users SET totp_secret = :k, totp_last_step = :s WHERE id = :id", { k: sealSecret(secret, key), s: step, id: h.u.id });
    logHub(db, h.u.id, "2fa_enabled", ip);
    return finish(db, secret, h.u, ip, t, "login");
}

export function enableOwn(db: Db, secret: string, uid: number, ticket: string, code: string, now = Date.now()): boolean {
    const tk = readTicket(secret, ticket, now);
    const u = userById(db, uid);
    if (!tk || tk.kind !== "enroll" || tk.uid !== uid || !u || sessionStamp(u.password_hash) !== tk.pv || !tk.sealed) return false;
    const key = openSecret(secret, tk.sealed);
    const step = key ? verifyTotp(key, code, now) : null;
    if (!key || step === null) return false;
    exec(db, "UPDATE users SET totp_secret = :k, totp_last_step = :s WHERE id = :id", { k: sealSecret(secret, key), s: step, id: uid });
    logHub(db, uid, "2fa_enabled");
    return true;
}

export function disableTotp(db: Db, uid: number, actorId: number | null, reason: "self" | "reset"): void {
    exec(db, "UPDATE users SET totp_secret = NULL, totp_last_step = NULL WHERE id = :id", { id: uid });
    logHub(db, actorId, reason === "self" ? "2fa_disabled" : "2fa_reset", `#${uid}`);
}

export function checkOwnCode(db: Db, secret: string, uid: number, code: string, now = Date.now()): boolean {
    const row = totpOf(db, uid);
    const key = row.totp_secret ? openSecret(secret, row.totp_secret) : null;
    const step = key ? verifyTotp(key, code, now, row.totp_last_step) : null;
    if (step === null) return false;
    exec(db, "UPDATE users SET totp_last_step = :s WHERE id = :id", { s: step, id: uid });
    return true;
}
