import "server-only";

import { clientIp } from "./api";
import { SESSION_COOKIE, verifySession } from "./auth/cookie";

export type RateRule = { limit: number; windowMs: number };

export const RATE_RULES = {
    ai: { limit: 20, windowMs: 60_000 },
    write: { limit: 120, windowMs: 60_000 },
} as const satisfies Record<string, RateRule>;

const AI_PATHS = ["/api/assistant/ask", "/api/assistant/answer"];
const OWN_LIMIT_PATHS = ["/api/auth/login", "/api/auth/otp"];
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function rateClass(method: string, pathname: string): keyof typeof RATE_RULES | null {
    if (!WRITE_METHODS.has(method.toUpperCase())) return null;
    if (OWN_LIMIT_PATHS.includes(pathname)) return null;
    return AI_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`)) ? "ai" : "write";
}

export function rateKey(req: Request, secret: string, trustProxy: boolean, now = Date.now()): string {
    const cookie = req.headers.get("cookie") ?? "";
    const raw = new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`).exec(cookie)?.[1];
    let session = null;
    try {
        session = verifySession(secret, raw ? decodeURIComponent(raw) : null, now);
    } catch {
        session = null;
    }
    return session ? `u:${session.uid}` : `ip:${clientIp(req, trustProxy)}`;
}

export class RateLimiter {
    private hits = new Map<string, number[]>();

    constructor(private readonly clock: () => number = () => Date.now()) {}

    take(key: string, rule: RateRule): boolean {
        const now = this.clock();
        if (this.hits.size > 10_000) for (const [k, q] of this.hits) if (!q.length || now - q[q.length - 1] > rule.windowMs) this.hits.delete(k);
        const q = (this.hits.get(key) ?? []).filter((t) => now - t < rule.windowMs);
        if (q.length >= rule.limit) {
            this.hits.set(key, q);
            return false;
        }
        q.push(now);
        this.hits.set(key, q);
        return true;
    }
}

const g = globalThis as { __hubRateLimiter?: RateLimiter };
export const rateLimiter: RateLimiter = (g.__hubRateLimiter ??= new RateLimiter());
