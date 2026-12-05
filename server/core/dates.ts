export type IsoDate = string;
export type MonthRange = [start: IsoDate, end: IsoDate];

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

function toUtc(d: IsoDate): Date {
    const m = ISO.exec(d);
    if (!m) throw new Error(`sana YYYY-MM-DD bo'lishi kerak: ${d}`);
    const out = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (out.getUTCDate() !== Number(m[3]) || out.getUTCMonth() !== Number(m[2]) - 1) throw new Error(`bunday sana yo'q: ${d}`);
    return out;
}

function fromUtc(d: Date): IsoDate {
    return d.toISOString().slice(0, 10);
}

export function parseDate(s: string): IsoDate {
    return fromUtc(toUtc(s));
}

export function isIsoDate(s: unknown): s is IsoDate {
    if (typeof s !== "string") return false;
    try {
        toUtc(s);
        return true;
    } catch {
        return false;
    }
}

export function addDays(d: IsoDate, n: number): IsoDate {
    const t = toUtc(d);
    t.setUTCDate(t.getUTCDate() + n);
    return fromUtc(t);
}

export function daysBetween(a: IsoDate, b: IsoDate): number {
    return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86_400_000);
}

export function isoWeekday(d: IsoDate): number {
    return toUtc(d).getUTCDay() || 7;
}

export function monthStart(d: IsoDate): IsoDate {
    return `${parseDate(d).slice(0, 8)}01`;
}

export function monthEnd(d: IsoDate): IsoDate {
    const t = toUtc(d);
    return fromUtc(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)));
}

export function prevMonth(d: IsoDate): IsoDate {
    return monthStart(addDays(monthStart(d), -1));
}

export function lastMonths(asOf: IsoDate, n: number, includeCurrent = false): MonthRange[] {
    let cursor = includeCurrent ? monthStart(asOf) : prevMonth(asOf);
    const months: MonthRange[] = [];
    for (let i = 0; i < n; i++) {
        const end = includeCurrent ? minDate(monthEnd(cursor), asOf) : monthEnd(cursor);
        months.push([cursor, end]);
        cursor = prevMonth(cursor);
    }
    return months.reverse();
}

export function minDate(a: IsoDate, b: IsoDate): IsoDate {
    return a <= b ? a : b;
}

function pad(n: number): string {
    return String(n).padStart(2, "0");
}

export function today(now: Date = new Date()): IsoDate {
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function nowLocal(now: Date = new Date()): string {
    return `${today(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

export function parseDateTime(v: unknown): Date | null {
    if (v === null || v === undefined || v === "") return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?$/.exec(String(v));
    if (!m) return null;
    const ms = m[7] ? Math.floor(Number(`0.${m[7]}`) * 1000) : 0;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0), ms);
}

export function isoSeconds(d: Date): string {
    return nowLocal(d).replace(" ", "T");
}
