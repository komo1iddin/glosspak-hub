import "server-only";

import { addDays, today } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { one, rows } from "@/server/core/sql";

import type { Abc, SupplyProfile } from "./profile";
import type { ReorderRules } from "./rules";
import { latestRun, runResults } from "./service";
import { listShipments, overdueShipments, type ShipmentRow } from "./shipments";
import { evaluateNewRule } from "./signals";

export const COVER_GROUPS = ["out", "late", "order", "enough", "idle"] as const;
export type CoverGroup = (typeof COVER_GROUPS)[number];

export type CoverRow = {
    code: string;
    name: string;
    abc: Abc;
    stock: number;
    inTransit: number;
    rate: number;
    days: number | null;
    group: CoverGroup;
    runningOut: boolean;
};

export type SupplyOverview = {
    asOf: string | null;
    today: string;
    leadDays: number;
    reviewDays: number;
    safetyDays: Record<Abc, number>;
    cover: CoverRow[];
    kpi: { runningOut: number; outOfStock: number; shipments: number; shipmentQty: number; late: number; lateDays: number | null; stockValue: number | null; stockAsOf: string | null };
    shipments: ShipmentRow[];
};

export function supplyOverview(db: Db, rules: ReorderRules, profile: SupplyProfile): SupplyOverview {
    const run = latestRun(db);
    const results = run ? runResults(db, run.id) : [];
    const cover: CoverRow[] = [];
    for (const n of evaluateNewRule(db, results, rules, profile) ?? []) {
        const stock = Math.max(n.stock, 0);
        const group: CoverGroup =
            n.days === null ? "idle" : stock <= 0 ? "out" : n.days < profile.leadDays ? "late" : n.days < profile.leadDays + profile.reviewDays + profile.safetyDays[n.abc] ? "order" : "enough";
        cover.push({ code: n.code, name: n.name, abc: n.abc, stock: n.stock, inTransit: n.inTransit, rate: n.rate, days: n.days, group, runningOut: n.runningOut });
    }
    cover.sort((a, b) => (a.days ?? Infinity) - (b.days ?? Infinity) || (a.code < b.code ? -1 : 1));

    const shipments = listShipments(db, { closed: 0 });
    const recent = rows<{ id: number }>(db, "SELECT id FROM reorder_shipments WHERE closed_by IS NOT NULL AND closed_on >= :d ORDER BY closed_on DESC LIMIT 12", { d: addDays(today(), -30) }).map((r) => r.id);
    const closed = recent.length ? listShipments(db, { closed: 50 }).filter((s) => recent.includes(s.id)) : [];
    const open = shipments.filter((s) => s.closedBy === null);
    const late = overdueShipments(db);
    const stockAsOf = one<string>(db, "SELECT MAX(as_of) FROM stock_snapshots");
    const stockValue = stockAsOf
        ? one<number>(db, "SELECT SUM(cost) FROM stock_snapshots WHERE as_of = :d AND product_key IN (SELECT product_key FROM reorder_products)", { d: stockAsOf })
        : null;
    return {
        asOf: run?.asOf ?? null,
        today: today(),
        leadDays: profile.leadDays,
        reviewDays: profile.reviewDays,
        safetyDays: { ...profile.safetyDays },
        cover,
        kpi: {
            runningOut: cover.filter((c) => c.runningOut).length,
            outOfStock: cover.filter((c) => c.group === "out").length,
            shipments: open.length,
            shipmentQty: open.reduce((s, x) => s + x.lines.reduce((a, l) => a + Math.max(l.qty - l.received, 0), 0), 0),
            late: late.length,
            lateDays: late.length ? Math.max(...late.map((l) => l.days)) : null,
            stockValue,
            stockAsOf,
        },
        shipments: [...open, ...closed],
    };
}

export function productMonths(db: Db, code: string, profile: SupplyProfile): { month: string; sold: number; stock: number | null }[] {
    const key = one<string>(db, "SELECT key FROM products WHERE code = :c", { c: code });
    if (!key) return [];
    const internal = profile.internalPartners.length
        ? rows<{ key: string }>(db, "SELECT key FROM customers WHERE name IN :n", { n: [...profile.internalPartners] }).map((r) => r.key)
        : [];
    const months = rows<{ month: string }>(db, "SELECT DISTINCT month FROM stock_monthly ORDER BY month DESC LIMIT 12").map((r) => r.month).reverse();
    if (!months.length) return [];
    const sold = new Map(
        rows<{ month: string; q: number }>(db, "SELECT month, SUM(qty) AS q FROM sales_facts WHERE product_key = :k AND month IN :m AND customer_key NOT IN :i GROUP BY month", {
            k: key,
            m: months,
            i: internal.length ? internal : [""],
        }).map((r) => [r.month, r.q]),
    );
    const stock = new Map(rows<{ month: string; q: number }>(db, "SELECT month, SUM(qty) AS q FROM stock_monthly WHERE product_key = :k AND month IN :m GROUP BY month", { k: key, m: months }).map((r) => [r.month, r.q]));
    return months.map((m) => ({ month: m.slice(0, 7), sold: sold.get(m) ?? 0, stock: stock.get(m) ?? null }));
}
