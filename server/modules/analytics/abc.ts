import { pySum } from "@/server/core/round";

import { ratio } from "./metrics";
import type { AnalyticsRules } from "./rules";

export type AbcClass = "A" | "B" | "C";
export const ABC_CLASSES: readonly AbcClass[] = ["A", "B", "C"];

export interface AbcInput {
    kod: string;
    summa: number | null;
}

export type AbcRow<T extends AbcInput> = T & { summa: number; sinf: AbcClass; ulush: number; kumulyativ: number };

export function abcClasses<T extends AbcInput>(rows: readonly T[], rules: Pick<AnalyticsRules, "abcAShare" | "abcBShare">): AbcRow<T>[] {
    const ranked = rows
        .filter((r) => (r.summa || 0) > 0)
        .sort((x, y) => (y.summa as number) - (x.summa as number) || (x.kod < y.kod ? -1 : x.kod > y.kod ? 1 : 0));
    const total = pySum(ranked.map((r) => r.summa as number));
    let cum = 0;
    return ranked.map((r) => {
        const summa = r.summa as number;
        const prev = cum / total;
        const sinf: AbcClass = prev < rules.abcAShare ? "A" : prev < rules.abcBShare ? "B" : "C";
        cum += summa;
        return { ...r, summa, sinf, ulush: summa / total, kumulyativ: cum / total };
    });
}

export interface AbcSummaryRow {
    sinf: AbcClass;
    products: number;
    sales: number;
    share: number;
    margin: number | null;
}

export function abcSummary(abc: readonly AbcRow<AbcInput & { foyda: number }>[]): AbcSummaryRow[] {
    return ABC_CLASSES.map((sinf) => {
        const part = abc.filter((r) => r.sinf === sinf);
        const sales = pySum(part.map((r) => r.summa));
        const profit = pySum(part.map((r) => r.foyda));
        const share = pySum(part.map((r) => r.ulush));
        return { sinf, products: part.length, sales, share, margin: ratio(profit, sales) };
    });
}
