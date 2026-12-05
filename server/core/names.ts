import "server-only";

import type { Locale } from "./auth";
import { translator } from "./i18n";

export const UNSPECIFIED = "Ko'rsatilmagan";
export const UNKNOWN = "Noma'lum";
export const NO_GROUP = "—";

export function localizeNames<T>(value: T, locale: Locale): T {
    let labels: Record<string, string> | null = null;
    const label = (s: string): string => {
        if (s !== UNSPECIFIED && s !== UNKNOWN) return s;
        if (!labels) {
            const t = translator(locale);
            labels = { [UNSPECIFIED]: t("names.unspecified"), [UNKNOWN]: t("names.unknown") };
        }
        return labels[s];
    };
    const walk = (v: unknown): unknown => {
        if (typeof v === "string") return label(v);
        if (Array.isArray(v)) return v.map(walk);
        if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
            const out: Record<string, unknown> = {};
            for (const [k, x] of Object.entries(v)) out[k] = walk(x);
            return out;
        }
        return v;
    };
    return walk(value) as T;
}
