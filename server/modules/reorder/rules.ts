import { z } from "zod";

import { pyFloat } from "./pyfmt";

export type BufferMode = "net" | "gross";

export interface ReorderRules {
    months: number;
    includeCurrentMonth: boolean;
    coverageMonths: number;
    bufferPct: number;
    bufferMode: BufferMode;
    subtractInTransit: boolean;
    productionStartMin: number;
    productionStartMax: number;
    productionReadyMax: number;
    transportTypical: number;
    transportFast: number;
    daysPerMonth: number;
    reviewBufferDays: number;
    roundUp: boolean;
    usePackSize: boolean;
    organizations: readonly string[];
    inTransitStaleDays: number;
}

export const REORDER_DEFAULTS: ReorderRules = Object.freeze({
    months: 3,
    includeCurrentMonth: false,
    coverageMonths: 3,
    bufferPct: 0.2,
    bufferMode: "net",
    subtractInTransit: true,
    productionStartMin: 10,
    productionStartMax: 15,
    productionReadyMax: 30,
    transportTypical: 25,
    transportFast: 15,
    daysPerMonth: 30,
    reviewBufferDays: 7,
    roundUp: true,
    usePackSize: true,
    organizations: [],
    inTransitStaleDays: 30,
});

export function leadTimeTypical(rules: ReorderRules): number {
    return rules.productionReadyMax + rules.transportTypical;
}

export function leadTimeFast(rules: ReorderRules): number {
    return rules.productionReadyMax + rules.transportFast;
}

const int = z.coerce.number().pipe(z.number().finite()).transform(Math.trunc);
const num = z.coerce.number().pipe(z.number().finite());
const section = <T extends z.ZodRawShape>(shape: T) => z.preprocess((v) => v ?? {}, z.object(shape).partial());
const nameList = z
    .array(z.unknown())
    .nullish()
    .transform((v) => (v ?? []).map((x) => String(x).trim()).filter(Boolean));

export const reorderYamlSchema = z.preprocess(
    (v) => v ?? {},
    z.object({
        scope: section({ organizations: nameList, iran_categories: nameList }),
        consumption: section({ months: int, include_current_month: z.boolean(), coverage_months: int }),
        safety: section({ buffer_pct: num, buffer_mode: z.string(), subtract_in_transit: z.boolean() }),
        lead_time_days: section({
            production_start_min: int,
            production_start_max: int,
            production_ready_max: int,
            transport_typical: int,
            transport_fast: int,
        }),
        timing: section({ days_per_month: int, review_buffer_days: int }),
        rounding: section({ round_up: z.boolean(), use_pack_size: z.boolean() }),
        in_transit: section({ stale_days: int }),
    }),
);

export function parseReorderRules(raw: unknown): ReorderRules {
    const y = reorderYamlSchema.parse(raw);
    const d = REORDER_DEFAULTS;
    const c = y.consumption ?? {};
    const s = y.safety ?? {};
    const lt = y.lead_time_days ?? {};
    const t = y.timing ?? {};
    const r = y.rounding ?? {};
    const rules: ReorderRules = {
        months: c.months ?? d.months,
        includeCurrentMonth: c.include_current_month ?? d.includeCurrentMonth,
        coverageMonths: c.coverage_months ?? d.coverageMonths,
        bufferPct: s.buffer_pct ?? d.bufferPct,
        bufferMode: (s.buffer_mode ?? d.bufferMode) as BufferMode,
        subtractInTransit: s.subtract_in_transit ?? d.subtractInTransit,
        productionStartMin: lt.production_start_min ?? d.productionStartMin,
        productionStartMax: lt.production_start_max ?? d.productionStartMax,
        productionReadyMax: lt.production_ready_max ?? d.productionReadyMax,
        transportTypical: lt.transport_typical ?? d.transportTypical,
        transportFast: lt.transport_fast ?? d.transportFast,
        daysPerMonth: t.days_per_month ?? d.daysPerMonth,
        reviewBufferDays: t.review_buffer_days ?? d.reviewBufferDays,
        roundUp: r.round_up ?? d.roundUp,
        usePackSize: r.use_pack_size ?? d.usePackSize,
        organizations: y.scope?.organizations ?? [],
        inTransitStaleDays: y.in_transit?.stale_days ?? d.inTransitStaleDays,
    };
    if (rules.bufferMode !== "net" && rules.bufferMode !== "gross") {
        throw new Error("safety.buffer_mode 'net' yoki 'gross' bo'lishi kerak");
    }
    if (rules.months < 1) throw new Error("consumption.months >= 1 bo'lishi kerak");
    return rules;
}

export function parseIranCategories(raw: unknown): string[] {
    return reorderYamlSchema.parse(raw).scope?.iran_categories ?? [];
}

export function rulesSnapshot(r: ReorderRules): Record<string, unknown> {
    return {
        months: r.months,
        include_current_month: r.includeCurrentMonth,
        coverage_months: r.coverageMonths,
        buffer_pct: r.bufferPct,
        buffer_mode: r.bufferMode,
        subtract_in_transit: r.subtractInTransit,
        production_start_min: r.productionStartMin,
        production_start_max: r.productionStartMax,
        production_ready_max: r.productionReadyMax,
        transport_typical: r.transportTypical,
        transport_fast: r.transportFast,
        days_per_month: r.daysPerMonth,
        review_buffer_days: r.reviewBufferDays,
        round_up: r.roundUp,
        use_pack_size: r.usePackSize,
        organizations: [...r.organizations],
        in_transit_stale_days: r.inTransitStaleDays,
        lead_time_typical: leadTimeTypical(r),
        lead_time_fast: leadTimeFast(r),
    };
}

export function rulesFromSnapshot(raw: Record<string, unknown>): ReorderRules {
    const d = REORDER_DEFAULTS;
    const n = (k: string, v: number) => (typeof raw[k] === "number" ? (raw[k] as number) : v);
    const b = (k: string, v: boolean) => (typeof raw[k] === "boolean" ? (raw[k] as boolean) : v);
    return {
        months: n("months", d.months),
        includeCurrentMonth: b("include_current_month", d.includeCurrentMonth),
        coverageMonths: n("coverage_months", d.coverageMonths),
        bufferPct: n("buffer_pct", d.bufferPct),
        bufferMode: raw.buffer_mode === "gross" ? "gross" : "net",
        subtractInTransit: b("subtract_in_transit", d.subtractInTransit),
        productionStartMin: n("production_start_min", d.productionStartMin),
        productionStartMax: n("production_start_max", d.productionStartMax),
        productionReadyMax: n("production_ready_max", d.productionReadyMax),
        transportTypical: n("transport_typical", d.transportTypical),
        transportFast: n("transport_fast", d.transportFast),
        daysPerMonth: n("days_per_month", d.daysPerMonth),
        reviewBufferDays: n("review_buffer_days", d.reviewBufferDays),
        roundUp: b("round_up", d.roundUp),
        usePackSize: b("use_pack_size", d.usePackSize),
        organizations: Array.isArray(raw.organizations) ? raw.organizations.map(String) : [],
        inTransitStaleDays: n("in_transit_stale_days", d.inTransitStaleDays),
    };
}

export interface IranProduct {
    code: string;
    packSize: number | null;
    note: string;
}

export interface InTransitItem {
    code: string;
    qty: number;
    orderedOn: string | null;
    eta: string | null;
    note: string;
}

type CsvRow = Record<string, string>;

function csvFloat(v: string, what: string): number {
    const x = pyFloat(v);
    if (x === null) throw new Error(`${what}: '${v}' son emas`);
    return x;
}

function csvDate(v: string, what: string): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
    if (!m || !d || d.getUTCDate() !== Number(m[3]) || d.getUTCMonth() !== Number(m[2]) - 1) {
        throw new Error(`${what}: '${v}' sana emas (YYYY-MM-DD)`);
    }
    return v;
}

export function parseIranProducts(rows: readonly CsvRow[]): IranProduct[] {
    return rows
        .filter((r) => r.code)
        .map((r) => ({
            code: r.code,
            packSize: r.pack_size ? Math.trunc(csvFloat(r.pack_size, "iran_products.csv pack_size")) : null,
            note: r.note ?? "",
        }));
}

export function parseInTransit(rows: readonly CsvRow[]): InTransitItem[] {
    return rows
        .filter((r) => r.code && r.qty)
        .map((r) => ({
            code: r.code,
            qty: csvFloat(r.qty, "in_transit.csv qty"),
            orderedOn: r.ordered_on ? csvDate(r.ordered_on, "in_transit.csv ordered_on") : null,
            eta: r.eta ? csvDate(r.eta, "in_transit.csv eta") : null,
            note: r.note ?? "",
        }));
}
