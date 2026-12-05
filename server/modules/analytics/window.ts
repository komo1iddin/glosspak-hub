import { addDays, monthEnd, monthStart } from "@/server/core/dates";

export const CURRENT = "joriy";
export const PREVIOUS = "oldingi";

export function periods(asOf: string): Record<typeof CURRENT | typeof PREVIOUS, [string, string]> {
    const first = monthStart(asOf);
    const end = asOf === first ? asOf : addDays(asOf, -1);
    const prevFirst = monthStart(addDays(first, -1));
    const prevLastDay = Number(monthEnd(prevFirst).slice(8, 10));
    const day = Math.min(Number(end.slice(8, 10)), prevLastDay);
    return {
        [CURRENT]: [first, end],
        [PREVIOUS]: [prevFirst, `${prevFirst.slice(0, 8)}${String(day).padStart(2, "0")}`],
    } as Record<typeof CURRENT | typeof PREVIOUS, [string, string]>;
}
