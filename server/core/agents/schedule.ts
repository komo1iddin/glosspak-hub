export type Schedule = { enabled: boolean; everyDays: number | null; weekdays: number[] | null; time: string };

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

function previousScheduledDay(weekdays: number[], now: Date): string | null {
    for (let i = 1; i <= 7; i++) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        if (weekdays.includes(d.getDay() || 7)) return day(d);
    }
    return null;
}

export function agentDue(s: Schedule, now: Date, last: string | null): boolean {
    if (!s.enabled) return false;
    const [h, m] = s.time.split(":").map(Number);
    if (now.getHours() * 60 + now.getMinutes() < h * 60 + m) return false;
    const today = day(now);
    if (last === today) return false;
    if (s.weekdays && !s.weekdays.includes(now.getDay() || 7)) {
        const missed = last === null ? null : previousScheduledDay(s.weekdays, now);
        if (missed === null || last === null || missed <= last) return false;
    }
    if (s.everyDays !== null && last !== null && daysBetween(last, today) < s.everyDays) return false;
    return true;
}

export function upcomingRun(s: Schedule, now: Date, last: string | null): string | null {
    if (!s.enabled) return null;
    const [h, m] = s.time.split(":").map(Number);
    for (let i = 0; i <= 31; i++) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, h, m);
        if (agentDue(s, i === 0 && now > d ? now : d, last)) return day(d);
    }
    return null;
}

export function nextRunDate(s: Schedule, from: Date): string | null {
    if (!s.enabled) return null;
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    for (let i = 1; i <= 31; i++) {
        d.setDate(d.getDate() + 1);
        if (s.weekdays && !s.weekdays.includes(d.getDay() || 7)) continue;
        if (s.everyDays !== null && i < s.everyDays) continue;
        return day(d);
    }
    return null;
}
