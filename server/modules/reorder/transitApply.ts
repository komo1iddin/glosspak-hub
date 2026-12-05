import "server-only";

import { nowLocal, today as localToday } from "@/server/core/dates";
import { transaction, type Db } from "@/server/core/db";
import { exec, rows } from "@/server/core/sql";

import { loadProfile, loadRules } from "./config";
import { createShipment, LEGACY_STAGE, setEta, setStage, type ShipmentStage } from "./shipments";
import { parsedProducts, parsedTotal, STAGES, type Line, type Parsed, type Stage, type TransitImport } from "./transit";

function stageFromColumn(col: Stage, current: ShipmentStage | null): ShipmentStage {
    if (current && LEGACY_STAGE[current] === col) return current;
    if (current === "ordered" && col === "iran") return current;
    return col === "iran" ? "ready" : col === "road" ? "road" : "arrived";
}

export function applyTransit(db: Db, parsed: Parsed, filename: string, username: string): TransitImport {
    const rules = loadRules();
    const profile = loadProfile(rules);
    return transaction(db, () => {
        exec(db, "DELETE FROM in_transit WHERE source IN ('import', 'order')");
        const at = nowLocal();
        const imp = {
            importedAt: at,
            filename: Array.from(filename).slice(0, 255).join(""),
            username: Array.from(username).slice(0, 64).join(""),
            rows: parsed.lines.length,
            products: parsedProducts(parsed),
            totalQty: parsedTotal(parsed),
        };
        const id = Number(
            exec(
                db,
                `INSERT INTO in_transit_imports (imported_at, filename, username, rows, products, total_qty)
                 VALUES (:importedAt, :filename, :username, :rows, :products, :totalQty)`,
                imp,
            ).lastInsertRowid,
        );
        const open = new Map(rows<{ id: number; stage: ShipmentStage }>(db, "SELECT id, stage FROM reorder_shipments WHERE closed_by IS NULL").map((r) => [r.id, r.stage]));
        const known = new Map<number, Line[]>();
        const fresh = new Map<Stage, Line[]>();
        for (const l of parsed.lines) {
            if (l.shipmentId !== null && open.has(l.shipmentId)) known.set(l.shipmentId, [...(known.get(l.shipmentId) ?? []), l]);
            else fresh.set(l.stage, [...(fresh.get(l.stage) ?? []), l]);
        }
        const sumByProduct = (lines: readonly Line[]) => {
            const qty = new Map<string, number>();
            for (const l of lines) qty.set(l.productKey, (qty.get(l.productKey) ?? 0) + l.qty);
            return qty;
        };
        const latestEta = (lines: readonly Line[]) => lines.map((l) => l.eta).filter((e): e is string => Boolean(e)).sort().pop() ?? null;
        for (const [sid, lines] of known) {
            for (const [k, q] of sumByProduct(lines)) {
                const changed = exec(db, "UPDATE reorder_shipment_lines SET qty = :q WHERE shipment_id = :sid AND product_key = :k", { sid, k, q }).changes;
                if (!changed) exec(db, "INSERT INTO reorder_shipment_lines (shipment_id, product_key, qty) VALUES (:sid, :k, :q)", { sid, k, q });
            }
            const col = STAGES[Math.max(...lines.map((l) => STAGES.indexOf(l.stage)))];
            const next = stageFromColumn(col, open.get(sid) ?? null);
            if (next !== open.get(sid)) setStage(db, sid, next, imp.username);
            const eta = latestEta(lines);
            if (eta) setEta(db, sid, eta, imp.username);
            const note = lines.map((l) => l.note).find(Boolean) ?? null;
            exec(db, "UPDATE reorder_shipments SET excel_missing_at = NULL, note = COALESCE(:note, note), updated_at = :at, updated_by = :u WHERE id = :sid", { sid, note, at, u: imp.username });
        }
        for (const [stage, lines] of fresh) {
            createShipment(
                db,
                {
                    source: "import",
                    orderedOn: localToday(),
                    stage: stageFromColumn(stage, null),
                    eta: latestEta(lines),
                    note: lines.map((l) => l.note).find(Boolean) ?? "",
                    user: imp.username,
                    lines: [...sumByProduct(lines)].map(([productKey, qty]) => ({ productKey, qty })),
                },
                rules,
                profile,
            );
        }
        for (const sid of open.keys()) {
            if (!known.has(sid)) exec(db, "UPDATE reorder_shipments SET excel_missing_at = COALESCE(excel_missing_at, :at) WHERE id = :sid", { sid, at });
        }
        return { id, ...imp };
    });
}
