import "server-only";

import { daysBetween, isoSeconds, parseDateTime, today } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { one, rows, search } from "@/server/core/sql";

import { expectedArrival, STATUSES, type ReorderNote, type Status } from "./engine";
import { ORDERED_STAGE } from "./orderTransit";
import { leadTimeFast, leadTimeTypical, REORDER_DEFAULTS, type ReorderRules } from "./rules";
import { latestRun, parseNotes } from "./service";
import { STAGES, type Stage } from "./transit";
import { statusOfOrder } from "./views";

export type TransitSource = "import" | "csv" | "order";
const SOURCES: readonly TransitSource[] = ["import", "csv", "order"];
export type TransitStage = Stage | typeof ORDERED_STAGE;
const transitStage = (s: string | null): TransitStage | null => (s === ORDERED_STAGE || (STAGES as readonly string[]).includes(s ?? "") ? (s as TransitStage) : null);

export function meta(): { statuses: Status[] } {
    return { statuses: [...STATUSES] };
}

export type HistoryRow = { runId: number; asOf: string; status: Status; products: number };

export function status(db: Db): { iranProducts: number; history: HistoryRow[] } {
    type R = { hisob_id: number; hisob_sanasi: string; holat_tartib: number; products: number };
    const history = rows<R>(
        db,
        `SELECT hisob_id, hisob_sanasi, holat, holat_tartib, COUNT(*) AS products
         FROM v_reorder_history GROUP BY hisob_id, hisob_sanasi, holat, holat_tartib
         ORDER BY hisob_id, holat_tartib`,
    ).map((r) => ({ runId: r.hisob_id, asOf: r.hisob_sanasi, status: statusOfOrder(r.holat_tartib), products: r.products }));
    return { iranProducts: one<number>(db, "SELECT COUNT(*) FROM reorder_products") ?? 0, history };
}

export type Kpi = { asOf: string | null; urgent: number; orderQty: number; orderAmount: number; outOfStock: number; products: number };

export function kpi(db: Db): Kpi {
    const r = rows<Record<string, number | string | null>>(
        db,
        `SELECT MAX(hisob_sanasi) AS asOf,
                SUM(CASE WHEN holat_tartib <= 2 THEN 1 ELSE 0 END) AS urgent,
                SUM(CASE WHEN buyurtma > 0 THEN buyurtma ELSE 0 END) AS orderQty,
                SUM(CASE WHEN buyurtma > 0 THEN buyurtma_summa ELSE 0 END) AS orderAmount,
                SUM(CASE WHEN ostatka <= 0 AND eng_kop_oy > 0 THEN 1 ELSE 0 END) AS outOfStock,
                COUNT(*) AS products
         FROM v_reorder_latest`,
    )[0];
    const n = (k: string) => Number(r[k] ?? 0);
    return { asOf: (r.asOf as string | null) ?? null, urgent: n("urgent"), orderQty: n("orderQty"), orderAmount: n("orderAmount"), outOfStock: n("outOfStock"), products: n("products") };
}

export type StatusTotal = { status: Status; products: number; orderAmount: number };

export function statusTotals(db: Db): StatusTotal[] {
    type R = { holat_tartib: number; products: number; orderAmount: number | null };
    const got = new Map(
        rows<R>(
            db,
            `SELECT holat_tartib, COUNT(*) AS products, SUM(CASE WHEN buyurtma > 0 THEN buyurtma_summa ELSE 0 END) AS orderAmount
             FROM v_reorder_latest GROUP BY holat, holat_tartib`,
        ).map((r) => [statusOfOrder(r.holat_tartib), r]),
    );
    return STATUSES.map((s) => ({ status: s, products: got.get(s)?.products ?? 0, orderAmount: got.get(s)?.orderAmount ?? 0 }));
}

export type TransitPart = { stage: TransitStage | null; qty: number; eta: string | null; orderedOn: string | null; note: string; source: TransitSource };

export type OrderLine = {
    status: Status;
    code: string;
    name: string;
    stock: number;
    inTransit: number;
    maxMonth: number;
    coverDays: number | null;
    orderQty: number;
    orderAmount: number | null;
    stockoutDate: string | null;
    orderDeadline: string | null;
    notes: ReorderNote[];
    packSize: number | null;
    inTransitDetail: TransitPart[];
    inTransitSources: TransitSource[];
    arrival: string | null;
};

function transitDetail(db: Db): Map<string, TransitPart[]> {
    type R = { kod: string; miqdor: number; bosqich: string | null; kutilgan_sana: string | null; buyurtma_sanasi: string | null; izoh: string | null; manba: TransitSource };
    const out = new Map<string, TransitPart[]>();
    for (const r of rows<R>(db, "SELECT kod, miqdor, bosqich, kutilgan_sana, buyurtma_sanasi, izoh, manba FROM v_in_transit ORDER BY kod")) {
        out.set(r.kod, [
            ...(out.get(r.kod) ?? []),
            {
                stage: transitStage(r.bosqich), qty: r.miqdor, eta: r.kutilgan_sana ? String(r.kutilgan_sana).slice(0, 10) : null,
                orderedOn: r.buyurtma_sanasi ? String(r.buyurtma_sanasi).slice(0, 10) : null, note: r.izoh ?? "", source: r.manba,
            },
        ]);
    }
    return out;
}

function latestLeadDays(db: Db): number {
    const s = latestRun(db)?.rules as Record<string, unknown> | undefined;
    const a = Number(s?.production_ready_max), b = Number(s?.transport_typical);
    return Number.isFinite(a) && Number.isFinite(b) ? a + b : leadTimeTypical(REORDER_DEFAULTS);
}

export function orderLines(db: Db, filter: { status?: Status | null; q?: string | null } = {}): OrderLine[] {
    const where = filter.status ? " WHERE v.holat_tartib = :order" : "";
    type R = Record<string, unknown> & { holat_tartib: number; kod: string; nomi: string; izoh: string };
    const raw = rows<R>(
        db,
        `SELECT v.holat_tartib, v.kod, v.nomi, v.ostatka, v.yolda, v.eng_kop_oy, v.zaxira_kun, v.buyurtma, v.buyurtma_summa,
                v.tugash_sanasi, v.buyurtma_muddati, v.izoh,
                (SELECT rp.pack_size FROM reorder_lines l JOIN reorder_products rp ON rp.product_key = l.product_key
                 WHERE l.run_id = v.hisob_id AND l.code = v.kod LIMIT 1) AS pack_size
         FROM v_reorder_latest v${where}
         ORDER BY v.holat_tartib, CASE WHEN v.zaxira_kun IS NULL THEN 1 ELSE 0 END, v.zaxira_kun, v.buyurtma DESC`,
        filter.status ? { order: STATUSES.indexOf(filter.status) + 1 } : {},
    );
    const detail = transitDetail(db);
    const lead = latestLeadDays(db);
    const lines = raw.map((r): OrderLine => {
        const parts = detail.get(r.kod) ?? [];
        return {
            status: statusOfOrder(r.holat_tartib),
            code: r.kod,
            name: r.nomi,
            stock: r.ostatka as number,
            inTransit: r.yolda as number,
            maxMonth: r.eng_kop_oy as number,
            coverDays: r.zaxira_kun as number | null,
            orderQty: r.buyurtma as number,
            orderAmount: r.buyurtma_summa as number | null,
            stockoutDate: r.tugash_sanasi as string | null,
            orderDeadline: r.buyurtma_muddati as string | null,
            notes: parseNotes(r.izoh),
            packSize: r.pack_size as number | null,
            inTransitDetail: parts,
            inTransitSources: SOURCES.filter((s) => parts.some((p) => p.source === s)),
            arrival: expectedArrival(parts, lead),
        };
    });
    return search(lines, filter.q, ["code", "name"]);
}

export type ProductDetail = OrderLine & {
    asOf: string;
    months: { month: string; qty: number }[];
    targetQty: number;
    netNeed: number;
    dailyRate: number;
};

export function productDetail(db: Db, code: string): ProductDetail | null {
    const line = orderLines(db).find((l) => l.code === code);
    const run = latestRun(db);
    if (!line || !run) return null;
    type R = { monthly: string; target_qty: number; net_need: number; daily_rate: number };
    const r = rows<R>(db, "SELECT monthly, target_qty, net_need, daily_rate FROM reorder_lines WHERE run_id = :id AND code = :code LIMIT 1", {
        id: run.id,
        code,
    })[0];
    const monthly = JSON.parse(r.monthly) as number[];
    return {
        ...line,
        asOf: run.asOf,
        months: run.months.map((m, i) => ({ month: m, qty: monthly[i] ?? 0 })),
        targetQty: r.target_qty,
        netNeed: r.net_need,
        dailyRate: r.daily_rate,
    };
}

export type TransitSummary = {
    import: { at: string; file: string; user: string; products: number; total: number; ageDays: number; stale: boolean } | null;
    stages: { stage: Stage | null; qty: number }[];
    csvRows: number;
    orderRows: number;
    staleDays: number;
};

export function transitSummary(db: Db, staleDays = REORDER_DEFAULTS.inTransitStaleDays, now: Date = new Date()): TransitSummary {
    type Imp = { import_vaqti: string; fayl: string; foydalanuvchi: string; mahsulotlar: number; jami: number };
    const imp = rows<Imp>(db, "SELECT * FROM v_in_transit_imports ORDER BY id DESC LIMIT 1")[0];
    const byStage = rows<{ bosqich: string; miqdor: number }>(
        db,
        "SELECT bosqich, SUM(miqdor) AS miqdor FROM v_in_transit WHERE manba = 'import' GROUP BY bosqich",
    );
    const order = (s: string) => ((STAGES as readonly string[]).includes(s) ? STAGES.indexOf(s as Stage) : 99);
    const stages = [...byStage]
        .sort((a, b) => order(a.bosqich) - order(b.bosqich))
        .map((r) => ({ stage: order(r.bosqich) < 99 ? (r.bosqich as Stage) : null, qty: r.miqdor }));
    let info: TransitSummary["import"] = null;
    if (imp) {
        const at = parseDateTime(imp.import_vaqti)!;
        const ageDays = daysBetween(today(at), today(now));
        info = { at: isoSeconds(at), file: imp.fayl, user: imp.foydalanuvchi, products: imp.mahsulotlar, total: imp.jami, ageDays, stale: ageDays > staleDays };
    }
    const count = (source: TransitSource) => one<number>(db, "SELECT COUNT(*) FROM v_in_transit WHERE manba = :s", { s: source }) ?? 0;
    return { import: info, stages, csvRows: count("csv"), orderRows: count("order"), staleDays };
}

export type RuleParams = {
    coverageMonths: number;
    bufferPct: number;
    daysPerMonth: number;
    productionReadyMax: number;
    transportFast: number;
    transportTypical: number;
    leadTimeFast: number;
    leadTimeTypical: number;
    reviewBufferDays: number;
    organizations: string[];
};

export function ruleParams(r: ReorderRules): RuleParams {
    return {
        coverageMonths: r.coverageMonths,
        bufferPct: r.bufferPct,
        daysPerMonth: r.daysPerMonth,
        productionReadyMax: r.productionReadyMax,
        transportFast: r.transportFast,
        transportTypical: r.transportTypical,
        leadTimeFast: leadTimeFast(r),
        leadTimeTypical: leadTimeTypical(r),
        reviewBufferDays: r.reviewBufferDays,
        organizations: [...r.organizations],
    };
}
