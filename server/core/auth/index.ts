import "server-only";

import { cache } from "react";

import { getHubDb } from "../db";
import type { Db } from "../db/connection";
import { loadSettings } from "../settings";
import { checkSecret, cookieOptions, REFRESH_AFTER_MS, SESSION_COOKIE, signSession, verifySession, type SessionPayload } from "./cookie";
import { DUMMY_HASH, sessionStamp, verifyPassword } from "./password";
import { LoginThrottle, type ThrottleStore } from "./throttle";
import { exec, rows } from "../sql";
import { customerScope, DEFAULT_LOCALE, effectiveGrants, findUser, grants, isLocale, setUserLocale, touchLogin, userById, type Locale } from "./users";
import { logHub } from "../audit";
import { enrollment, hasTotp, signTicket } from "./twoFactor";

export { SESSION_COOKIE, SESSION_HOURS, signSession, verifySession } from "./cookie";
export { DUMMY_HASH, hashPassword, loginKey, MIN_PASSWORD_LEN, sessionStamp, verifyPassword } from "./password";
export { LoginThrottle, type ThrottleStore } from "./throttle";
export { checkOwnCode, completeEnroll, completeOtp, disableTotp, enableOwn, enrollment, hasTotp, type SecondStep } from "./twoFactor";
export * from "./users";

export const LOCALE_COOKIE = "hub_locale";

export type Session = { login: string; name: string; locale: Locale; grants: string[]; scope: string | null };

export type ResolvedSession = { session: Session; userId: number; payload: SessionPayload };

export function sessionFromCookie(db: Db, secret: string, value: string | undefined | null): ResolvedSession | null {
    const payload = verifySession(secret, value);
    if (!payload) return null;
    const u = userById(db, payload.uid);
    if (!u || !u.is_active || payload.pv !== sessionStamp(u.password_hash)) return null;
    return {
        session: (() => {
            const stored = grants(db, u.id);
            return { login: u.username, name: u.display_name?.trim() || u.username, locale: isLocale(u.locale) ? u.locale : DEFAULT_LOCALE, grants: effectiveGrants(stored), scope: customerScope(u, stored) };
        })(),
        userId: u.id,
        payload,
    };
}

export function hasPermission(session: Session | null, permission: string): boolean {
    return Boolean(session?.grants.includes(permission));
}

const g = globalThis as typeof globalThis & { __hubThrottle?: LoginThrottle };
export const throttle: LoginThrottle = (g.__hubThrottle ??= new LoginThrottle());

export type LoginResult =
    | { ok: true; session: Session; cookie: string }
    | { ok: false; status: 401 | 429; code: "invalid_credentials" | "too_many_attempts" }
    | { ok: false; status: 200; code: "second_factor"; step: "otp" | "enroll"; ticket: string; key?: string; uri?: string };

const stores = new WeakMap<Db, ThrottleStore>();
export function throttleStore(db: Db): ThrottleStore {
    let s = stores.get(db);
    if (!s) {
        s = {
            load: (since) => rows<{ key: string; at: number }>(db, "SELECT key, at FROM login_failures WHERE at >= :s ORDER BY at", { s: since }),
            add: (key, at) => {
                exec(db, "INSERT INTO login_failures (key, at) VALUES (:k, :a)", { k: key, a: at });
                exec(db, "DELETE FROM login_failures WHERE at < :old", { old: at - 86_400_000 });
            },
            clear: (key) => void exec(db, "DELETE FROM login_failures WHERE key = :k", { k: key }),
        };
        stores.set(db, s);
    }
    return s;
}

export async function login(db: Db, secret: string, ip: string, username: string, password: string, t: LoginThrottle = throttle, opts: { require2fa?: boolean } = {}): Promise<LoginResult> {
    checkSecret(secret);
    t.attach(throttleStore(db));
    if (t.blocked(ip, username)) return { ok: false, status: 429, code: "too_many_attempts" };
    const user = findUser(db, username.trim());
    const ok = await verifyPassword(password, user ? user.password_hash : DUMMY_HASH);
    if (!(user && ok && user.is_active)) {
        t.failed(ip, username);
        logHub(db, user?.id ?? null, "login_failed", `${username.trim().slice(0, 64)} ${ip}`);
        return { ok: false, status: 401, code: "invalid_credentials" };
    }
    if (hasTotp(db, user.id)) return { ok: false, status: 200, code: "second_factor", step: "otp", ticket: signTicket(secret, { uid: user.id, pv: sessionStamp(user.password_hash), kind: "otp" }) };
    if (opts.require2fa) return { ok: false, status: 200, code: "second_factor", step: "enroll", ...enrollment(secret, user) };
    t.reset(ip, username);
    touchLogin(db, user.id);
    logHub(db, user.id, "login", ip);
    const cookie = signSession(secret, user.id, sessionStamp(user.password_hash));
    return { ok: true, session: sessionFromCookie(db, secret, cookie)!.session, cookie };
}

async function cookieStore() {
    const { cookies } = await import("./requestCookies");
    return cookies();
}
export const getSession: () => Promise<Session | null> = cache(async () => (await resolveRequestSession())?.session ?? null);

export const resolveRequestSession: () => Promise<ResolvedSession | null> = cache(async () => {
    const store = await cookieStore();
    const value = store.get(SESSION_COOKIE)?.value;
    if (!value) return null;
    const settings = loadSettings();
    return sessionFromCookie(await getHubDb(settings.databasePath), settings.webSecretKey, value);
});

export async function setSessionCookie(value: string): Promise<void> {
    (await cookieStore()).set(SESSION_COOKIE, value, cookieOptions(loadSettings().webHttpsOnly));
}

export async function clearSessionCookie(): Promise<void> {
    (await cookieStore()).delete(SESSION_COOKIE);
}

export async function refreshSessionCookie(r: ResolvedSession): Promise<void> {
    if (Date.now() - r.payload.iat < REFRESH_AFTER_MS) return;
    await setSessionCookie(signSession(loadSettings().webSecretKey, r.userId, r.payload.pv));
}

export async function setLocale(locale: Locale): Promise<void> {
    const settings = loadSettings();
    (await cookieStore()).set(LOCALE_COOKIE, locale, { path: "/", sameSite: "lax", httpOnly: true, secure: settings.webHttpsOnly, maxAge: 365 * 86_400 });
    const r = await resolveRequestSession();
    if (r) setUserLocale(await getHubDb(settings.databasePath), r.userId, locale);
}

export async function getRequestLocale(): Promise<Locale> {
    const session = await getSession();
    if (session) return session.locale;
    const v = (await cookieStore()).get(LOCALE_COOKIE)?.value;
    return isLocale(v) ? v : DEFAULT_LOCALE;
}

export { isPortalOnly, PORTAL } from "./portal";
export { canSeeMargin, isMarginKey, MARGIN_GRANT, redactMargin } from "./margin";
