import "server-only";

import { addDays, nowLocal, today } from "@/server/core/dates";
import { transaction, type Db } from "@/server/core/db";
import { exec, rows } from "@/server/core/sql";

import type { SupplyProfile } from "./profile";
import { SHIPMENT_STAGES, type ShipmentStage } from "./shipments";

const MOVING: ReadonlySet<ShipmentStage> = new Set(["road", "customs", "arrived", "received"]);

export type AllocLine = { lineId: number; shipmentId: number; productKey: string; qty: number; orderedOn: string; stage: ShipmentStage };
export type Receipt = { productKey: string; date: string; qty: number };

export function allocate(lines: readonly AllocLine[], receipts: readonly Receipt[], fastLeadDays: number): Map<number, { received: number; last: string | null }> {
    const out = new Map(lines.map((l) => [l.lineId, { received: 0, last: null as string | null }]));
    const byProduct = new Map<string, AllocLine[]>();
    for (const l of lines) byProduct.set(l.productKey, [...(byProduct.get(l.productKey) ?? []), l]);
    for (const list of byProduct.values()) list.sort((a, b) => (a.orderedOn < b.orderedOn ? -1 : a.orderedOn > b.orderedOn ? 1 : a.shipmentId - b.shipmentId));
    const sorted = [...receipts].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    for (const r of sorted) {
        let left = r.qty;
        for (const l of byProduct.get(r.productKey) ?? []) {
            if (left <= 1e-9) break;
            const from = MOVING.has(l.stage) ? l.orderedOn : addDays(l.orderedOn, fastLeadDays);
            if (r.date < from) continue;
            const o = out.get(l.lineId) as { received: number; last: string | null };
            const take = Math.min(left, l.qty - o.received);
            if (take <= 1e-9) continue;
            o.received += take;
            o.last = r.date;
            left -= take;
        }
    }
    return out;
}

export function applyReceipts(db: Db, profile: SupplyProfile): { closed: number[]; reopened: number[] } {
    const lines = rows<AllocLine & { closedBy: string | null }>(
        db,
        `SELECT l.id AS lineId, s.id AS shipmentId, l.product_key AS productKey, l.qty, s.ordered_on AS orderedOn, s.stage, s.closed_by AS closedBy
         FROM reorder_shipment_lines l JOIN reorder_shipments s ON s.id = l.shipment_id WHERE s.ordered_on >= :since`,
        { since: addDays(today(), -400) },
    );
    if (!lines.length) return { closed: [], reopened: [] };
    const snap = rows<{ d: string | null; at: string | null }>(db, "SELECT MAX(as_of) AS d, MAX(synced_at) AS at FROM stock_snapshots WHERE as_of = (SELECT MAX(as_of) FROM stock_snapshots)")[0];
    let receipts: Receipt[] = [];
    if (snap?.d) {
        const internal = profile.internalPartners.length
            ? rows<{ key: string }>(db, "SELECT key FROM customers WHERE name IN :n", { n: [...profile.internalPartners] }).map((r) => r.key)
            : [];
        try {
            receipts = rows<Receipt>(
                db,
                `SELECT l.product_key AS productKey, substr(h.date, 1, 10) AS date, SUM(CASE WHEN h.kind = 'purchase' THEN l.qty ELSE -l.qty END) AS qty
                 FROM documents_lines l JOIN documents_headers h ON h.key = l.doc_key
                 WHERE h.posted = 1 AND h.deleted = 0 AND h.kind IN ('purchase', 'supplier_return') AND l.product_key IN :k
                   AND substr(h.date, 1, 10) >= :from AND substr(h.date, 1, 10) <= :to AND (:at IS NULL OR h.synced_at <= :at)
                   AND h.partner_key NOT IN :internal
                 GROUP BY 1, 2 HAVING qty > 0`,
                {
                    k: [...new Set(lines.map((l) => l.productKey))],
                    from: lines.reduce((m, l) => (l.orderedOn < m ? l.orderedOn : m), lines[0].orderedOn),
                    to: snap.d,
                    at: snap.at,
                    internal: internal.length ? internal : [""],
                },
            );
        } catch {
            receipts = [];
        }
    }
    const got = allocate(lines, receipts, profile.leadDaysFast);
    const closed: number[] = [];
    const reopened: number[] = [];
    transaction(db, () => {
        for (const l of lines) exec(db, "UPDATE reorder_shipment_lines SET received_qty = :r WHERE id = :id", { id: l.lineId, r: got.get(l.lineId)?.received ?? 0 });
        const byShip = new Map<number, (AllocLine & { closedBy: string | null })[]>();
        for (const l of lines) byShip.set(l.shipmentId, [...(byShip.get(l.shipmentId) ?? []), l]);
        for (const [id, ls] of byShip) {
            const full = ls.every((l) => (got.get(l.lineId)?.received ?? 0) >= l.qty - 1e-6);
            const any = ls.some((l) => (got.get(l.lineId)?.received ?? 0) > 0);
            const last = ls.reduce<string | null>((m, l) => {
                const d = got.get(l.lineId)?.last ?? null;
                return d && (!m || d > m) ? d : m;
            }, null);
            const closedBy = ls[0].closedBy;
            if (full && closedBy === null) {
                exec(db, "UPDATE reorder_shipments SET stage = 'received', closed_by = 'auto', closed_on = :d, updated_at = :now, updated_by = '1C' WHERE id = :id", { id, d: last, now: nowLocal() });
                exec(db, "UPDATE reorder_shipment_stages SET fact_date = COALESCE(fact_date, :d) WHERE shipment_id = :id AND stage IN ('arrived', 'received')", { id, d: last });
                closed.push(id);
            } else if (!full && closedBy === "auto") {
                exec(db, "UPDATE reorder_shipments SET stage = 'arrived', closed_by = NULL, closed_on = NULL, updated_at = :now, updated_by = '1C' WHERE id = :id", { id, now: nowLocal() });
                exec(db, "UPDATE reorder_shipment_stages SET fact_date = NULL WHERE shipment_id = :id AND stage = 'received'", { id });
                reopened.push(id);
            } else if (any && closedBy === null && SHIPMENT_STAGES.indexOf(ls[0].stage) < SHIPMENT_STAGES.indexOf("arrived")) {
                exec(db, "UPDATE reorder_shipments SET stage = 'arrived', updated_at = :now, updated_by = '1C' WHERE id = :id", { id, now: nowLocal() });
                exec(db, "UPDATE reorder_shipment_stages SET fact_date = COALESCE(fact_date, :d) WHERE shipment_id = :id AND stage = 'arrived'", { id, d: last });
            }
        }
    });
    return { closed, reopened };
}

