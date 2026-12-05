const NUM = new RegExp(
    String.raw`(?<![\p{L}\p{N}_.,])(-?\d{1,3}(?:[^\S\r\n]\d{3})+(?:[.,]\d+)?|-?\d{1,3}(?:,\d{3})+\.\d+|-?\d{1,3}(?:,\d{3}){2,}|-?\d+(?:[.,]\d+)?)\s*(mlrd|mln|ming|млрд|млн|минг|тыс)?`,
    "giu",
);
const SCALE: Record<string, number> = { mlrd: 1e9, mln: 1e6, ming: 1e3, млрд: 1e9, млн: 1e6, минг: 1e3, тыс: 1e3 };

export function numbersIn(text: string): number[] {
    const out: number[] = [];
    for (const m of text.matchAll(NUM)) {
        let s = m[1].replace(/[^\S\r\n]/g, "");
        s = (s.match(/,/g) ?? []).length === 1 && !s.includes(".") ? s.replace(",", ".") : s.replaceAll(",", "");
        const v = Number(s);
        if (Number.isFinite(v)) out.push(v * (SCALE[(m[2] ?? "").toLowerCase()] ?? 1));
    }
    return out;
}
