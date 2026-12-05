import { addDays, daysBetween, isoWeekday, monthStart } from "@/server/core/dates";
import { pySum } from "@/server/core/round";

export type DailyAmounts = Readonly<Record<string, number>>;

export function monthDays(anyDay: string): string[] {
    const first = monthStart(anyDay);
    const nxt = monthStart(addDays(first, 32));
    return Array.from({ length: daysBetween(first, nxt) }, (_, i) => addDays(first, i));
}

export interface PaceRow {
    kun: number;
    joriy: number | null;
    oldingi: number | null;
    kunlik: number | null;
}

export interface Pace {
    oy: string;
    oldingiOy: string;
    kunlar: number;
    jamiKunlar: number;
    oyKunlari: number;
    sotuv: number;
    oldingiShuDavr: number;
    ozgarish: number | null;
    prognoz: number | null;
    oldingiOyJami: number;
    prognozOzgarish: number | null;
    kunlikOrtacha: number | null;
    series: PaceRow[];
}

export function pace(sales: DailyAmounts, today: string, workdays: ReadonlySet<number>): Pace {
    const get = (d: string) => sales[d] ?? 0;
    const cur = monthDays(today);
    const prev = monthDays(addDays(cur[0], -1));
    const isWork = (d: string) => workdays.has(isoWeekday(d));

    const passed = cur.filter((d) => d < today);
    const k = passed.filter(isWork).length;
    const n = cur.filter(isWork).length;
    const mtd = pySum(passed.map(get));

    let prevSame = 0;
    let seen = 0;
    for (const d of prev) {
        if (seen >= k && isWork(d)) break;
        prevSame += get(d);
        seen += isWork(d) ? 1 : 0;
    }
    if (k === 0) prevSame = 0;
    const prevTotal = pySum(prev.map(get));
    const forecast = k ? (mtd / k) * n : null;

    const delta = (a: number | null, b: number): number | null => (a !== null && b ? (a - b) / Math.abs(b) : null);

    const series: PaceRow[] = [];
    let cCur = 0;
    let cPrev = 0;
    for (let i = 0; i < Math.max(cur.length, prev.length); i++) {
        const row: PaceRow = { kun: i + 1, joriy: null, oldingi: null, kunlik: null };
        if (i < cur.length && cur[i] < today) {
            cCur += get(cur[i]);
            row.joriy = cCur;
            row.kunlik = get(cur[i]);
        }
        if (i < prev.length) {
            cPrev += get(prev[i]);
            row.oldingi = cPrev;
        }
        series.push(row);
    }

    return {
        oy: cur[0].slice(0, 7),
        oldingiOy: prev[0].slice(0, 7),
        kunlar: k,
        jamiKunlar: n,
        oyKunlari: cur.length,
        sotuv: mtd,
        oldingiShuDavr: prevSame,
        ozgarish: delta(mtd, prevSame),
        prognoz: forecast,
        oldingiOyJami: prevTotal,
        prognozOzgarish: delta(forecast, prevTotal),
        kunlikOrtacha: k ? mtd / k : null,
        series,
    };
}
