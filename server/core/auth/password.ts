import "server-only";

import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

import { HubError } from "../errors";

const N = 2 ** 14;
const R = 8;
const P = 1;
export const MIN_PASSWORD_LEN = 8;

function scryptAsync(password: string, salt: Buffer, n: number, r: number, p: number, keylen: number): Promise<Buffer> {
    return new Promise((resolve, reject) =>
        scrypt(Buffer.from(password, "utf8"), salt, keylen, { N: n, r, p, maxmem: 256 * n * r + 1024 * 1024 }, (err, dk) =>
            err ? reject(err) : resolve(dk),
        ),
    );
}

export async function hashPassword(password: string): Promise<string> {
    if ([...password].length < MIN_PASSWORD_LEN) {
        throw new HubError(`Parol kamida ${MIN_PASSWORD_LEN} belgidan iborat bo'lishi kerak`, "password_too_short");
    }
    const salt = randomBytes(16);
    const dk = await scryptAsync(password, salt, N, R, P, 32);
    return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${dk.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
    const parts = stored.split("$");
    if (parts.length !== 6 || parts[0] !== "scrypt") return false;
    const [, n, r, p, saltB64, dkB64] = parts;
    try {
        const expected = Buffer.from(dkB64, "base64");
        const nums = [n, r, p].map((x) => Number(x));
        if (!expected.length || nums.some((x) => !Number.isInteger(x) || x <= 0)) return false;
        const dk = await scryptAsync(password, Buffer.from(saltB64, "base64"), nums[0], nums[1], nums[2], expected.length);
        return timingSafeEqual(dk, expected);
    } catch {
        return false;
    }
}

export const DUMMY_HASH = "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

export function loginKey(username: string): string {
    return username.trim().toLowerCase();
}

export function sessionStamp(passwordHash: string): string {
    return createHash("sha256").update(passwordHash).digest("hex").slice(0, 16);
}
