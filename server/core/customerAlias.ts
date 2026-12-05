export const ALIAS_PREFIX = "M-";

export function customerAlias(code: string, key: string): string {
    const c = (code || "").trim();
    if (/^\d+$/.test(c)) return ALIAS_PREFIX + BigInt(c).toString();
    return ALIAS_PREFIX + (c.replace(/[^0-9A-Za-z]/g, "") || key.slice(0, 8));
}
