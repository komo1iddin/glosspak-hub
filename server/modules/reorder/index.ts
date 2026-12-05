import "server-only";

import type { ModuleManifest } from "@/server/core/registry";

import { commands } from "./cli";
import { calculate, sync } from "./jobs";
import { meta, status } from "./queries";
import { entries } from "./agent";
import { koalaAgent } from "./agentImport";
import { APPROVE_PERMISSION, REVIEW_PERMISSION } from "./orders";
import { metricDefs } from "./metricDefs";
import { events, telegramActions } from "./tgEvents";
import { views } from "./views";

export const TRANSIT_PERMISSION = "reorder.transit";

export const manifest: ModuleManifest = {
    name: "reorder",
    title: "Koala buyurtma",
    depends: ["base"],
    tables: ["reorder_runs", "reorder_lines", "in_transit", "in_transit_imports", "reorder_products", "reorder_orders", "reorder_order_lines", "reorder_shipments", "reorder_shipment_lines", "reorder_shipment_stages"],
    views: ["v_reorder_latest", "v_reorder_history", "v_in_transit", "v_in_transit_imports", "v_reorder_orders"],
    viewSql: views,
    jobs: [
        { name: "sync", run: sync, critical: true },
        { name: "calculate", run: calculate, kind: "calc", critical: true },
    ],
    router: "/api/reorder",
    meta: () => meta(),
    status,
    cli: commands,
    agentTools: entries,
    agents: () => [koalaAgent()],
    metrics: metricDefs,
    events,
    telegramActions,
    permissions: [
        [TRANSIT_PERMISSION, "Yo'ldagi tovarni Excel'dan yuklash (Koala buyurtmasini o'zgartiradi)"],
        [REVIEW_PERMISSION, "Koala buyurtma qoralamasini ko'rib chiqish va miqdorni tuzatish (menejer)"],
        [APPROVE_PERMISSION, "Ko'rib chiqilgan Koala buyurtmasini tasdiqlash yoki qaytarish (CEO)"],
    ],
};

export { STATUSES, STATUS_PRIORITY, type ReorderNote, type ReorderResult, type Status } from "./engine";
export { loadRules } from "./config";
export { DEFAULT_STALE_LATE_DAYS, lateSplit, staleLateDays, type LateSplit } from "./lateAge";
export {
    kpi,
    orderLines,
    productDetail,
    ruleParams,
    statusTotals,
    transitSummary,
    type HistoryRow,
    type Kpi,
    type OrderLine,
    type ProductDetail,
    type RuleParams,
    type StatusTotal,
    type TransitPart,
    type TransitSource,
    type TransitSummary,
} from "./queries";
export { latestReport, rerunLatest, type Rerun } from "./runner";
export { latestRun, type ReorderRun } from "./service";
export { NS, noteText, notesText, statusLabel, warningText, type ReorderWarning } from "./texts";
export { applyTransit } from "./transitApply";
export {
    parsedByStage,
    parsedProducts,
    parsedTotal,
    parseTransit,
    STAGES,
    TransitFileError,
    type Line as TransitLine,
    type Parsed as TransitParsed,
    type Stage,
    type Unmatched as TransitUnmatched,
} from "./transit";
export { templateFilename, transitTemplate } from "./transitTemplate";
export { exportColumns, exportRows } from "./export";
export { currentOrder, orderAction, orderFile, type OrderBrief, type OrderView } from "./ordersApi";
export { REVIEW_PERMISSION, APPROVE_PERMISSION, type OrderLineRow, type OrderStatus } from "./orders";
export * as schema from "./schema";
export { COVER_GROUPS, productMonths, supplyOverview, type CoverGroup, type CoverRow, type SupplyOverview } from "./overview";
export { isShipmentStage, setStage, SHIPMENT_STAGES, type ShipmentRow, type ShipmentStage } from "./shipments";
export { loadProfile } from "./config";
