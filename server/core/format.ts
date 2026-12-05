export type FormatLocale = "uz-Cyrl" | "ru";

const NBSP = " ";
const EMPTY = "—";
const isNum = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

export function fixed(v: number | null | undefined, digits: number): string {
    if (!isNum(v)) return EMPTY;
    const rounded = v.toFixed(digits);
    const negative = rounded.startsWith("-") && Number(rounded) !== 0;
    const [intPart, frac] = rounded.replace("-", "").split(".");
    return `${negative ? "-" : ""}${intPart.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP)}${frac ? `,${frac}` : ""}`;
}

const UNITS: Record<FormatLocale, { bn: string; mn: string }> = { "uz-Cyrl": { bn: "млрд", mn: "млн" }, ru: { bn: "млрд", mn: "млн" } };

export function moneyShort(v: number | null | undefined, locale: FormatLocale): string {
    if (!isNum(v)) return EMPTY;
    const a = Math.abs(v);
    if (a >= 1e9) return `${fixed(v / 1e9, 1)}${NBSP}${UNITS[locale].bn}`;
    if (a >= 1e6) return `${fixed(v / 1e6, 1)}${NBSP}${UNITS[locale].mn}`;
    return fixed(v, 0);
}

export const percent = (ratio: number | null | undefined, digits = 1): string => (isNum(ratio) ? `${fixed(ratio * 100, digits)}%` : EMPTY);

export const signedPercent = (ratio: number | null | undefined, digits = 1): string => (isNum(ratio) ? `${ratio > 0 ? "+" : ""}${percent(ratio, digits)}` : EMPTY);

export const dmy = (iso: string | null | undefined): string => (iso && iso.length >= 10 ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : EMPTY);
