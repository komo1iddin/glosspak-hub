import "server-only";

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_S = 30;
export const TOTP_WINDOW = 1;
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
    let bits = 0;
    let value = 0;
    let out = "";
    for (const byte of buf) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            out += B32[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) out += B32[(value << (5 - bits)) & 31];
    return out;
}

export function base32Decode(s: string): Buffer {
    const clean = s.toUpperCase().replace(/[\s=-]/g, "");
    let bits = 0;
    let value = 0;
    const out: number[] = [];
    for (const ch of clean) {
        const i = B32.indexOf(ch);
        if (i < 0) throw new Error("base32");
        value = (value << 5) | i;
        bits += 5;
        if (bits >= 8) {
            out.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
    }
    return Buffer.from(out);
}

export function hotp(key: Buffer, counter: number, digits = TOTP_DIGITS, algo: "sha1" | "sha256" | "sha512" = "sha1"): string {
    const msg = Buffer.alloc(8);
    msg.writeBigUInt64BE(BigInt(counter));
    const h = createHmac(algo, key).update(msg).digest();
    const o = h[h.length - 1] & 0x0f;
    const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
    return String(bin % 10 ** digits).padStart(digits, "0");
}

export const stepOf = (nowMs: number) => Math.floor(nowMs / 1000 / TOTP_PERIOD_S);

export function totp(key: Buffer, nowMs: number, digits = TOTP_DIGITS, algo: "sha1" | "sha256" | "sha512" = "sha1"): string {
    return hotp(key, stepOf(nowMs), digits, algo);
}

export function verifyTotp(secretB32: string, code: string, nowMs: number, lastStep: number | null = null): number | null {
    const c = code.replace(/\s/g, "");
    if (!/^\d{6}$/.test(c)) return null;
    const key = base32Decode(secretB32);
    const now = stepOf(nowMs);
    for (let d = -TOTP_WINDOW; d <= TOTP_WINDOW; d++) {
        const step = now + d;
        if (lastStep !== null && step <= lastStep) continue;
        const want = Buffer.from(hotp(key, step));
        if (timingSafeEqual(want, Buffer.from(c))) return step;
    }
    return null;
}

export const newTotpSecret = () => base32Encode(randomBytes(20));

export function otpauthUri(issuer: string, account: string, secretB32: string): string {
    const label = encodeURIComponent(`${issuer}:${account}`);
    return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_S}`;
}

const keyOf = (appSecret: string) => createHash("sha256").update(`hub-totp:${appSecret}`).digest();

export function sealSecret(appSecret: string, secretB32: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", keyOf(appSecret), iv);
    const enc = Buffer.concat([c.update(secretB32, "utf8"), c.final()]);
    return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), enc.toString("base64url")].join(".");
}

export function openSecret(appSecret: string, sealed: string): string | null {
    const [v, iv, tag, enc] = sealed.split(".");
    if (v !== "v1" || !iv || !tag || !enc) return null;
    try {
        const d = createDecipheriv("aes-256-gcm", keyOf(appSecret), Buffer.from(iv, "base64url"));
        d.setAuthTag(Buffer.from(tag, "base64url"));
        return Buffer.concat([d.update(Buffer.from(enc, "base64url")), d.final()]).toString("utf8");
    } catch {
        return null;
    }
}
