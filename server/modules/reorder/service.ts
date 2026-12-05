import "server-only";

import { rmSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";

import { lastMonths } from "@/server/core/dates";
import { transaction, type Db } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { exec, one, orgFilter, rows, type Orgs } from "@/server/core/sql";
import { resolve as resolveOrgs } from "@/server/modules/base";

import { evaluateAll, expectedArrival, type ReorderInput, type ReorderNote, type ReorderResult, type Status } from "./engine";
import { loadProfile } from "./config";
import { syncApprovedTransit } from "./orderTransit";
import { applyReceipts } from "./receipts";
import { TRANSIT_SQL } from "./shipments";
import { leadTimeTypical, rulesSnapshot, type ReorderRules } from "./rules";
import type { ReorderWarning } from "./texts";
import { importNote } from "./transit";

export class NoDataError extends HubError {
    constructor(message: string, code: string, params: Record<string, unknown> = {}) {
        super(message, code, params);
        this.name = "NoDataError";
    }
}

export type ReorderRun = { id: number; asOf: string; months: string[]; rules: Record<string, unknown>; reportPath: string };

export function buildInputs(
    db: Db,
    asOf: string,
    rules: ReorderRules,
    orgKeys: Orgs = null,
): { inputs: ReorderInput[]; months: string[]; stockDate: string } {
    const months = lastMonths(asOf, rules.months, rules.includeCurrentMonth).map(([start]) => start);

    const stockDate = one<string>(db, "SELECT MAX(as_of) FROM stock_snapshots WHERE as_of <= :asOf", { asOf });
    if (stockDate === null) throw new NoDataError("Ostatka ma'lumoti yo'q. Avval: hub sync", "reorder_no_stock");

    const [orgCond, orgParams] = orgFilter(orgKeys);
    const cons = new Map<string, number>();
    const synced = new Set<string>();
    type Qty = { product_key: string; month: string; qty: number };
    for (const r of rows<Qty>(db, `SELECT product_key, month, qty FROM monthly_consumption WHERE month IN :months${orgCond}`, { months, ...orgParams })) {
        const k = `${r.product_key}|${r.month}`;
        cons.set(k, (cons.get(k) ?? 0) + r.qty);
        synced.add(r.month);
    }
    if (months.every((m) => !synced.has(m))) {
        throw new NoDataError(`${months.join(", ")} oylari uchun rasxod yo'q. Avval: hub sync`, "reorder_no_consumption", { months });
    }

    const stock = new Map<string, number>();
    for (const r of rows<{ product_key: string; qty: number }>(db, `SELECT product_key, qty FROM stock_snapshots WHERE as_of = :d${orgCond}`, { d: stockDate, ...orgParams })) {
        stock.set(r.product_key, (stock.get(r.product_key) ?? 0) + r.qty);
    }
    const transit = new Map<string, number>();
    const parts = new Map<string, { qty: number; eta: string | null; orderedOn: string | null }[]>();
    for (const r of rows<{ product_key: string; qty: number; eta: string | null; ordered_on: string | null }>(db, `SELECT product_key, qty, eta, ordered_on FROM (${TRANSIT_SQL})`)) {
        transit.set(r.product_key, (transit.get(r.product_key) ?? 0) + r.qty);
        parts.set(r.product_key, [...(parts.get(r.product_key) ?? []), { qty: r.qty, eta: r.eta, orderedOn: r.ordered_on }]);
    }

    type P = { key: string; code: string; name: string; pack_size: number | null };
    const inputs = rows<P>(
        db,
        "SELECT p.key, p.code, p.name, rp.pack_size FROM products p JOIN reorder_products rp ON rp.product_key = p.key ORDER BY p.code",
    ).map((p) => ({
        productKey: p.key,
        code: p.code,
        name: p.name,
        monthly: months.map((m) => cons.get(`${p.key}|${m}`) ?? 0),
        stock: stock.get(p.key) ?? 0,
        inTransit: transit.get(p.key) ?? 0,
        arrival: expectedArrival(parts.get(p.key) ?? [], leadTimeTypical(rules)),
        packSize: p.pack_size,
    }));
    return { inputs, months, stockDate };
}

export function runReorder(db: Db, asOf: string, rules: ReorderRules): { run: ReorderRun; results: ReorderResult[]; warnings: ReorderWarning[] } {
    const [orgKeys, missingOrgs] = resolveOrgs(db, [...rules.organizations]);
    const warnings: ReorderWarning[] = [];
    if (missingOrgs.length) warnings.push({ code: "orgs_missing", names: missingOrgs });
    syncApprovedTransit(db);
    applyReceipts(db, loadProfile(rules));
    const { inputs, months, stockDate } = buildInputs(db, asOf, rules, orgKeys);
    if (stockDate !== asOf) warnings.push({ code: "stock_date", stockDate, asOf });
    if (rules.subtractInTransit) warnings.push(...importNote(db, rules.inTransitStaleDays, asOf));
    const results = evaluateAll(inputs, asOf, rules);

    const run: ReorderRun = { id: 0, asOf, months, rules: rulesSnapshot(rules), reportPath: "" };
    transaction(db, () => {
        run.id = Number(
            exec(db, "INSERT INTO reorder_runs (as_of, months, rules) VALUES (:asOf, :months, :rules)", {
                asOf,
                months: JSON.stringify(months),
                rules: JSON.stringify(run.rules),
            }).lastInsertRowid,
        );
        for (const r of results) {
            exec(
                db,
                `INSERT INTO reorder_lines (run_id, product_key, code, name, monthly, max_month, target_qty, stock, in_transit,
                     net_need, order_qty, daily_rate, cover_days, stockout_date, order_deadline, status, comment)
                 VALUES (:runId, :productKey, :code, :name, :monthly, :maxMonth, :targetQty, :stock, :inTransit,
                     :netNeed, :orderQty, :dailyRate, :coverDays, :stockoutDate, :orderDeadline, :status, :comment)`,
                { ...r, runId: run.id, monthly: JSON.stringify(r.monthly), comment: JSON.stringify(r.notes) },
            );
        }
    });
    return { run, results, warnings };
}

export function setReportPath(db: Db, runId: number, path: string): void {
    exec(db, "UPDATE reorder_runs SET report_path = :path WHERE id = :runId", { path, runId });
}

export function deleteRun(db: Db, runId: number): void {
    transaction(db, () => {
        exec(db, "DELETE FROM reorder_lines WHERE run_id = :runId", { runId });
        exec(db, "DELETE FROM reorder_runs WHERE id = :runId", { runId });
    });
}

const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

export function pruneSameDay(db: Db, run: Pick<ReorderRun, "id" | "asOf" | "reportPath">, reportsDir: string | null): number {
    const old = rows<{ id: number; report_path: string }>(db, "SELECT id, report_path FROM reorder_runs WHERE as_of = :asOf AND id < :id", {
        asOf: run.asOf,
        id: run.id,
    });
    const root = reportsDir ? resolvePath(  reportsDir) : null;
    const current = resolvePath(  run.reportPath || "");
    const files = old
        .map((r) => (r.report_path ? resolvePath(  r.report_path) : null))
        .filter((p): p is string => Boolean(root && p && samePath(dirname(p), root!) && !samePath(p, current)));
    for (const r of old) deleteRun(db, r.id);
    for (const f of files) rmSync(  f, { force: true });
    return old.length;
}

type LineRow = {
    product_key: string;
    code: string;
    name: string;
    monthly: string;
    max_month: number;
    target_qty: number;
    stock: number;
    in_transit: number;
    net_need: number;
    order_qty: number;
    daily_rate: number;
    cover_days: number | null;
    stockout_date: string | null;
    order_deadline: string | null;
    status: Status;
    comment: string;
};

export function runResults(db: Db, runId: number): ReorderResult[] {
    return rows<LineRow>(db, "SELECT * FROM reorder_lines WHERE run_id = :runId ORDER BY id", { runId }).map((l) => ({
        productKey: l.product_key,
        code: l.code,
        name: l.name,
        monthly: JSON.parse(l.monthly) as number[],
        maxMonth: l.max_month,
        targetQty: l.target_qty,
        stock: l.stock,
        inTransit: l.in_transit,
        netNeed: l.net_need,
        orderQty: l.order_qty,
        dailyRate: l.daily_rate,
        coverDays: l.cover_days,
        stockoutDate: l.stockout_date,
        orderDeadline: l.order_deadline,
        status: l.status,
        notes: parseNotes(l.comment),
    }));
}

export function parseNotes(comment: string | null): ReorderNote[] {
    try {
        const v = JSON.parse(comment || "[]") as unknown;
        return Array.isArray(v) ? (v as ReorderNote[]) : [];
    } catch {
        return [];
    }
}

export function latestRun(db: Db): ReorderRun | null {
    type R = { id: number; as_of: string; months: string; rules: string; report_path: string };
    const r = rows<R>(db, "SELECT id, as_of, months, rules, report_path FROM reorder_runs ORDER BY id DESC LIMIT 1")[0];
    return r ? { id: r.id, asOf: r.as_of, months: JSON.parse(r.months), rules: JSON.parse(r.rules), reportPath: r.report_path } : null;
}
