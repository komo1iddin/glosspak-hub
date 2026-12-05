import { z } from "zod";

import { leadTimeFast, leadTimeTypical, type ReorderRules } from "./rules";

export type Abc = "A" | "B" | "C";
export const ABC: readonly Abc[] = ["A", "B", "C"];

export type RuleChoice = "old" | "new";

export interface SupplyProfile {
    rule: RuleChoice;
    reviewDays: number;
    safetyDays: Readonly<Record<Abc, number>>;
    abcA: number;
    abcB: number;
    demandMonths: number;
    growthMin: number;
    growthMax: number;
    oneOffFactor: number;
    seasonal: readonly string[];
    internalPartners: readonly string[];
    truckKg: number | null;
    leadDays: number;
    leadDaysFast: number;
}

const num = z.coerce.number().pipe(z.number().finite());
const int = num.transform(Math.trunc);

export const profileYamlSchema = z.preprocess(
    (v) => v ?? {},
    z
        .object({
            profile: z.preprocess(
                (v) => v ?? {},
                z
                    .object({
                        rule: z.enum(["old", "new"]),
                        review_days: int,
                        safety_days: z.object({ A: int, B: int, C: int }).partial(),
                        abc: z.object({ a: num, b: num }).partial(),
                        demand_months: int,
                        growth: z.object({ min: num, max: num }).partial(),
                        one_off_factor: num,
                        truck_kg: num.nullable(),
                        internal_partners: z
                            .array(z.unknown())
                            .nullish()
                            .transform((v) => (v ?? []).map((x) => String(x).trim()).filter(Boolean)),
                        seasonal: z
                            .array(z.unknown())
                            .nullish()
                            .transform((v) => (v ?? []).map((x) => String(x).trim()).filter(Boolean)),
                    })
                    .partial(),
            ),
        })
        .passthrough(),
);

export const PROFILE_DEFAULTS = Object.freeze({
    rule: "old" as RuleChoice,
    reviewDays: 7,
    safetyDays: Object.freeze({ A: 21, B: 14, C: 7 }),
    abcA: 0.8,
    abcB: 0.95,
    demandMonths: 3,
    growthMin: 1,
    growthMax: 1.2,
    oneOffFactor: 5,
});

export function parseProfile(raw: unknown, rules: ReorderRules): SupplyProfile {
    const p = profileYamlSchema.parse(raw).profile ?? {};
    const d = PROFILE_DEFAULTS;
    const profile: SupplyProfile = {
        rule: p.rule ?? d.rule,
        reviewDays: p.review_days ?? d.reviewDays,
        safetyDays: { ...d.safetyDays, ...(p.safety_days ?? {}) },
        abcA: p.abc?.a ?? d.abcA,
        abcB: p.abc?.b ?? d.abcB,
        demandMonths: p.demand_months ?? d.demandMonths,
        growthMin: p.growth?.min ?? d.growthMin,
        growthMax: p.growth?.max ?? d.growthMax,
        oneOffFactor: p.one_off_factor ?? d.oneOffFactor,
        seasonal: p.seasonal ?? [],
        internalPartners: p.internal_partners ?? [],
        truckKg: p.truck_kg ?? null,
        leadDays: leadTimeTypical(rules),
        leadDaysFast: leadTimeFast(rules),
    };
    if (profile.reviewDays < 1) throw new Error("profile.review_days >= 1 bo'lishi kerak");
    if (profile.demandMonths < 1) throw new Error("profile.demand_months >= 1 bo'lishi kerak");
    if (!(profile.abcA > 0 && profile.abcA < profile.abcB && profile.abcB <= 1)) throw new Error("profile.abc: 0 < a < b <= 1 bo'lishi kerak");
    if (!(profile.growthMin > 0 && profile.growthMin <= profile.growthMax)) throw new Error("profile.growth: 0 < min <= max bo'lishi kerak");
    if (!(profile.oneOffFactor > 1)) throw new Error("profile.one_off_factor > 1 bo'lishi kerak");
    for (const c of ABC) if (profile.safetyDays[c] < 0) throw new Error(`profile.safety_days.${c} >= 0 bo'lishi kerak`);
    return profile;
}
