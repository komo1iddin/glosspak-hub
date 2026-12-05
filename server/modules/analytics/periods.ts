export function monthOf(v: string): string {
    return String(v).slice(0, 7);
}

export function monthIndex(ym: string): number {
    const [y, m] = ym.split("-");
    return Number(y) * 12 + Number(m) - 1;
}

export function firstDay(ym: string): string {
    return `${monthOf(ym)}-01`;
}

export function addMonths(ym: string, n: number): string {
    const i = monthIndex(ym) + n;
    const y = Math.floor(i / 12);
    const m = (((i % 12) + 12) % 12) + 1;
    return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;
}

export type Compare = "prev" | "yoy";

export interface Period {
    months: string[];
    dan: string | null;
    gacha: string | null;
    prevDan: string | null;
    prevGacha: string | null;
    available: string[];
}

export function resolvePeriod(
    months: readonly string[],
    dan: string | null | undefined,
    gacha: string | null | undefined,
    defaultLen = 3,
    compare: Compare = "prev",
): Period {
    if (!months.length) {
        return { months: [], dan: null, gacha: null, prevDan: null, prevGacha: null, available: [] };
    }
    const g = gacha != null && months.includes(gacha) ? gacha : months[months.length - 1];
    const fallback = maxStr(months[0], addMonths(g, -(defaultLen - 1)));
    const d = dan != null && months.includes(dan) && dan <= g ? dan : fallback;
    const n = monthIndex(g) - monthIndex(d) + 1;
    return {
        months: months.filter((m) => d <= m && m <= g),
        dan: d,
        gacha: g,
        prevDan: compare === "yoy" ? addMonths(d, -12) : addMonths(d, -n),
        prevGacha: compare === "yoy" ? addMonths(g, -12) : addMonths(d, -1),
        available: [...months],
    };
}

function maxStr(a: string, b: string): string {
    return a >= b ? a : b;
}
