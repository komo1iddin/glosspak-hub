export const MARGIN_GRANT = "sales.margin";

const KEY = /^(?!foydalanuvchi)(?:.*(?:profit|Profit|margin|Margin|marja|Marja).*|foyda\w*|tannarx|birlik_tannarx|yalpi\w*|cogs)$/;

export function isMarginKey(key: string): boolean {
    return KEY.test(key);
}

export function redactMargin<T>(value: T): T {
    if (Array.isArray(value)) return value.map((v) => redactMargin(v)) as T;
    if (!value || typeof value !== "object" || value instanceof Date || ArrayBuffer.isView(value)) return value;
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = isMarginKey(k) ? null : redactMargin(v);
    return out as T;
}

export function canSeeMargin(grants: readonly string[]): boolean {
    return grants.includes(MARGIN_GRANT);
}
