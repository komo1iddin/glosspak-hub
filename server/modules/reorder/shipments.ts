import "server-only";

import { addDays, nowLocal, today } from "@/server/core/dates";
import { transaction, type Db } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { exec, one, rows } from "@/server/core/sql";

import type { SupplyProfile } from "./profile";
import type { ReorderRules } from "./rules";

export const SHIPMENT_STAGES = ["ordered", "production", "ready", "transport", "road", "customs", "arrived", "received"] as const;
export type ShipmentStage = (typeof SHIPMENT_STAGES)[number];
export const isShipmentStage = (s: string): s is ShipmentStage => (SHIPMENT_STAGES as readonly string[]).includes(s);

export const LEGACY_STAGE: Readonly<Record<ShipmentStage, "ordered" | "iran" | "road" | "tashkent">> = {
    ordered: "ordered",
    production: "iran",
    ready: "iran",
    transport: "iran",
    road: "road",
    customs: "road",
    arrived: "tashkent",
    received: "tashkent",
};

export const LEGACY_STAGE_SQL = `CASE s.stage ${SHIPMENT_STAGES.map((k) => `WHEN '${k}' THEN '${LEGACY_STAGE[k]}'`).join(" ")} END`;

function planDates(orderedOn: string, rules: ReorderRules, profile: Pick<SupplyProfile, "leadDays">): Partial<Record<ShipmentStage, string>> {
    return {
        ordered: orderedOn,
        production: addDays(orderedOn, rules.productionStartMax),
        ready: addDays(orderedOn, rules.productionReadyMax),
        received: addDays(orderedOn, profile.leadDays),
    };
}

export type NewShipment = {
    source: "order" | "import" | "manual";
    orderId?: number | null;
    orderedOn: string;
    stage?: ShipmentStage;
    eta?: string | null;
    note?: string;
    user: string;
    lines: readonly { productKey: string; qty: number }[];
};

export function createShipment(db: Db, s: NewShipment, rules: ReorderRules, profile: Pick<SupplyProfile, "leadDays">): number {
    const plan = planDates(s.orderedOn, rules, profile);
    const stage = s.stage ?? "ordered";
    const eta = s.eta ?? plan.received ?? null;
    const id = Number(
        exec(
            db,
            `INSERT INTO reorder_shipments (created_by, source, order_id, stage, ordered_on, eta, note, updated_by)
             VALUES (:user, :source, :orderId, :stage, :orderedOn, :eta, :note, :user)`,
            { user: s.user.slice(0, 64), source: s.source, orderId: s.orderId ?? null, stage, orderedOn: s.orderedOn, eta, note: (s.note ?? "").slice(0, 255) },
        ).lastInsertRowid,
    );
    for (const l of s.lines) {
        if (!(l.qty > 0)) continue;
        exec(db, "INSERT INTO reorder_shipment_lines (shipment_id, product_key, qty) VALUES (:id, :k, :q)", { id, k: l.productKey, q: l.qty });
    }
    for (const k of SHIPMENT_STAGES) {
        const planDate = k === "received" ? eta : (plan[k] ?? null);
        const fact = k === "ordered" ? s.orderedOn : k === stage ? today() : null;
        exec(db, "INSERT INTO reorder_shipment_stages (shipment_id, stage, plan_date, fact_date) VALUES (:id, :k, :p, :f)", { id, k, p: planDate, f: fact });
    }
    return id;
}

export function shipmentsFromOrders(db: Db, rules: ReorderRules, profile: Pick<SupplyProfile, "leadDays">): number {
    const orders = rows<{ id: number; approved_at: string; approved_by: string | null }>(
        db,
        `SELECT o.id, o.approved_at, o.approved_by FROM reorder_orders o
         WHERE o.status = 'approved' AND o.approved_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM reorder_shipments s WHERE s.order_id = o.id) ORDER BY o.id`,
    );
    let created = 0;
    for (const o of orders) {
        transaction(db, () => {
            const lines = rows<{ productKey: string; qty: number }>(db, "SELECT product_key AS productKey, final_qty AS qty FROM reorder_order_lines WHERE order_id = :id AND final_qty > 0", { id: o.id });
            if (!lines.length) return;
            createShipment(db, { source: "order", orderId: o.id, orderedOn: o.approved_at.slice(0, 10), user: o.approved_by ?? "", note: `№${o.id}`, lines }, rules, profile);
            exec(db, "UPDATE reorder_orders SET status = 'superseded' WHERE status IN ('draft', 'reviewed') AND id > :id", { id: o.id });
            created++;
        });
    }
    return created;
}

export function setStage(db: Db, id: number, stage: ShipmentStage, user: string, date: string = today()): void {
    const s = one<string>(db, "SELECT stage FROM reorder_shipments WHERE id = :id", { id });
    if (s === null) throw new HubError(`yuk topilmadi: ${id}`, "not_found", { id });
    transaction(db, () => {
        const closed = stage === "received";
        exec(
            db,
            `UPDATE reorder_shipments SET stage = :stage, closed_by = CASE WHEN :closed THEN COALESCE(closed_by, 'manual') ELSE NULL END,
                    closed_on = CASE WHEN :closed THEN COALESCE(closed_on, :date) ELSE NULL END, updated_at = :now, updated_by = :user WHERE id = :id`,
            { id, stage, closed: closed ? 1 : 0, date, now: nowLocal(), user: user.slice(0, 64) },
        );
        exec(db, "UPDATE reorder_shipment_stages SET fact_date = COALESCE(fact_date, :date) WHERE shipment_id = :id AND stage = :stage", { id, stage, date });
    });
}

export function setEta(db: Db, id: number, eta: string, user: string): void {
    exec(db, "UPDATE reorder_shipments SET eta = :eta, updated_at = :now, updated_by = :user WHERE id = :id", { id, eta, now: nowLocal(), user: user.slice(0, 64) });
    exec(db, "UPDATE reorder_shipment_stages SET plan_date = :eta WHERE shipment_id = :id AND stage = 'received'", { id, eta });
}

export const TRANSIT_SQL = `
    SELECT l.product_key, l.qty - l.received_qty AS qty, ${LEGACY_STAGE_SQL} AS stage, s.eta, s.ordered_on, s.note,
           CASE s.source WHEN 'order' THEN 'order' ELSE 'import' END AS source, s.id AS shipment_id, NULL AS import_id
    FROM reorder_shipment_lines l JOIN reorder_shipments s ON s.id = l.shipment_id
    WHERE s.closed_by IS NULL AND l.qty - l.received_qty > 1e-9
    UNION ALL
    SELECT t.product_key, t.qty, t.stage, t.eta, t.ordered_on, t.note, t.source, NULL, t.import_id FROM in_transit t
`;

export type ShipmentRow = {
    id: number;
    source: string;
    orderId: number | null;
    stage: ShipmentStage;
    orderedOn: string;
    eta: string | null;
    closedBy: string | null;
    closedOn: string | null;
    note: string;
    excelMissingAt: string | null;
    lines: { productKey: string; code: string; name: string; qty: number; received: number }[];
    stages: { stage: ShipmentStage; plan: string | null; fact: string | null }[];
};

export function listShipments(db: Db, opts: { closed?: number } = {}): ShipmentRow[] {
    type S = Omit<ShipmentRow, "lines" | "stages">;
    const base = `SELECT id, source, order_id AS orderId, stage, ordered_on AS orderedOn, eta, closed_by AS closedBy, closed_on AS closedOn, note, excel_missing_at AS excelMissingAt FROM reorder_shipments`;
    const list = [
        ...rows<S>(db, `${base} WHERE closed_by IS NULL ORDER BY ordered_on DESC, id DESC`),
        ...rows<S>(db, `${base} WHERE closed_by IS NOT NULL ORDER BY closed_on DESC, id DESC LIMIT :n`, { n: opts.closed ?? 10 }),
    ];
    if (!list.length) return [];
    const ids = list.map((s) => s.id);
    const lines = rows<{ sid: number; productKey: string; code: string; name: string; qty: number; received: number }>(
        db,
        `SELECT l.shipment_id AS sid, l.product_key AS productKey, p.code, p.name, l.qty, l.received_qty AS received
         FROM reorder_shipment_lines l JOIN products p ON p.key = l.product_key WHERE l.shipment_id IN :ids ORDER BY p.code`,
        { ids },
    );
    const stages = rows<{ sid: number; stage: ShipmentStage; plan: string | null; fact: string | null }>(
        db,
        "SELECT shipment_id AS sid, stage, plan_date AS plan, fact_date AS fact FROM reorder_shipment_stages WHERE shipment_id IN :ids",
        { ids },
    );
    return list.map((s) => ({
        ...s,
        lines: lines.filter((l) => l.sid === s.id).map(({ sid: _sid, ...l }) => l),
        stages: SHIPMENT_STAGES.map((k) => {
            const r = stages.find((x) => x.sid === s.id && x.stage === k);
            return { stage: k, plan: r?.plan ?? null, fact: r?.fact ?? null };
        }),
    }));
}

export function overdueShipments(db: Db, asOf: string = today()): { id: number; eta: string; days: number; stage: ShipmentStage; qty: number; note: string }[] {
    return rows<{ id: number; eta: string; days: number; stage: ShipmentStage; qty: number; note: string }>(
        db,
        `SELECT s.id, s.eta, CAST(julianday(:d) - julianday(s.eta) AS INTEGER) AS days, s.stage, SUM(l.qty - l.received_qty) AS qty, s.note
         FROM reorder_shipments s JOIN reorder_shipment_lines l ON l.shipment_id = s.id
         WHERE s.closed_by IS NULL AND s.eta IS NOT NULL AND s.eta < :d GROUP BY s.id ORDER BY s.eta`,
        { d: asOf },
    );
}
