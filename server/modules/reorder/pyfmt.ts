import { pyRound } from "@/server/core/round";

export function pyFixed(x: number, n: number): string {
    return pyRound(x, n).toFixed(n);
}

export function thousands(x: number): string {
    const s = pyFixed(x, 0);
    const neg = s.startsWith("-");
    const digits = neg ? s.slice(1) : s;
    return (neg ? "-" : "") + digits.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

export function pyG(x: number): string {
    if (Number.isNaN(x)) return "nan";
    if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
    if (x === 0) return Object.is(x, -0) ? "-0" : "0";
    const [mant, expText] = x.toExponential(5).split("e");
    const exp = Number(expText);
    const strip = (s: string) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);
    if (exp < -4 || exp >= 6) return `${strip(mant)}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
    return strip(x.toFixed(5 - exp));
}

export function pyFloat(s: string): number | null {
    const t = s.trim().replace(/(\d)_(?=\d)/g, "$1");
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(t)) return Number(t);
    const m = /^([+-]?)(inf|infinity|nan)$/i.exec(t);
    if (!m) return null;
    if (m[2].toLowerCase() === "nan") return Number.NaN;
    return m[1] === "-" ? -Infinity : Infinity;
}

export function dmy(iso: string): string {
    return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}

export function dm(iso: string): string {
    return `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
}

export function dmyHm(at: string): string {
    return `${dmy(at.slice(0, 10))} ${at.slice(11, 16)}`;
}

const HYPHEN = /(?<=[\p{L}_]{2}-)(?=[\p{L}_])/u;

export function shorten(text: string, width: number, placeholder = "..."): string {
    const words = text.trim().split(/\s+/).filter(Boolean);
    const norm = words.join(" ");
    if (norm.length <= width) return norm;
    const chunks: string[] = [];
    words.forEach((w, i) => {
        if (i) chunks.push(" ");
        chunks.push(...w.split(HYPHEN));
    });
    const line: string[] = [];
    let len = 0;
    for (const ch of chunks) {
        if (len + ch.length > width) {
            if (!line.length) {
                line.push(ch.slice(0, width));
                len = width;
            }
            break;
        }
        line.push(ch);
        len += ch.length;
    }
    if (line.length && line[line.length - 1] === " ") len -= line.pop()!.length;
    while (line.length) {
        if (line[line.length - 1].trim() && len + placeholder.length <= width) return line.join("") + placeholder;
        len -= line.pop()!.length;
    }
    return placeholder.trimStart();
}
