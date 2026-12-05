export interface MonthProgress {
    reja: number;
    bajarildi: number;
    kutilgan: number;
    farq: number;
    prognozBajarish: number | null;
    yetadi: boolean | null;
    kerakKunlik: number | null;
}

export function monthProgress(
    plan: number | null | undefined,
    mtd: number,
    forecast: number | null,
    passed: number,
    workdays: number,
): MonthProgress | null {
    if (!plan) return null;
    const expected = workdays ? (plan * passed) / workdays : 0;
    const left = workdays - passed;
    return {
        reja: plan,
        bajarildi: mtd / plan,
        kutilgan: expected,
        farq: mtd - expected,
        prognozBajarish: forecast !== null ? forecast / plan : null,
        yetadi: forecast !== null ? forecast >= plan : null,
        kerakKunlik: left > 0 ? Math.max(plan - mtd, 0) / left : null,
    };
}

export type PlanMonthStatus = "kelasi" | "joriy" | "bajarildi" | "bajarilmadi" | "rejasiz";

export interface PlanMonthRow {
    oy: string;
    reja: number | null;
    fakt: number | null;
    farq: number | null;
    bajarildi: number | null;
    holat: PlanMonthStatus;
    prognoz: number | null;
    prognozBajarish: number | null;
}

export function planVsFact(
    months: readonly string[],
    plans: Readonly<Record<string, number>>,
    facts: Readonly<Record<string, number>>,
    current: string,
    forecast: number | null,
): PlanMonthRow[] {
    return months.map((m) => {
        const plan = plans[m] || null;
        const fact = facts[m] ?? null;
        const row: PlanMonthRow = {
            oy: m,
            reja: plan,
            fakt: m <= current ? fact : null,
            farq: null,
            bajarildi: null,
            holat: "kelasi",
            prognoz: null,
            prognozBajarish: null,
        };
        if (m === current) {
            row.holat = "joriy";
            row.prognoz = forecast;
            row.prognozBajarish = plan && forecast !== null ? forecast / plan : null;
        } else if (m < current) {
            if (plan) {
                const f = fact || 0;
                row.farq = f - plan;
                row.bajarildi = f / plan;
                row.holat = f >= plan ? "bajarildi" : "bajarilmadi";
            } else {
                row.holat = "rejasiz";
            }
        }
        if (m === current && plan) row.bajarildi = (fact || 0) / plan;
        return row;
    });
}
