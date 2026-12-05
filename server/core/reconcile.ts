import "server-only";

import type { Source } from "@/server/connectors/protocol";

import type { IsoDate } from "./dates";
import { nowLocal } from "./dates";
import type { Db } from "./db/connection";
import { transaction } from "./db/connection";
import type { ControlResult, ModuleManifest } from "./registry";
import { exec, rows } from "./sql";

export const TOLERANCE = 1;
export const WINDOW_DAYS = 60;

export type ReconcileRow = { control: string; period: string; hub: number; onec: number; diff: number; ok: boolean; reloaded: boolean; note: string };
export type Reconciliation = { runAt: string; ok: boolean; rows: ReconcileRow[] };

const differs = (r: ControlResult, tolerance: number) => Math.abs(r.hub - r.onec) > tolerance;
const keyOf = (r: { control: string; period: string }) => `${r.control}\u0000${r.period}`;

async function check(db: Db, modules: readonly ModuleManifest[], source: Source, asOf: IsoDate, windowDays: number): Promise<ControlResult[]> {
    const out: ControlResult[] = [];
    for (const m of modules) for (const c of m.controls ?? []) out.push(...(await c({ db, source, asOf, windowDays })));
    return out;
}

export async function reconcile(
    db: Db,
    modules: readonly ModuleManifest[],
    source: Source,
    asOf: IsoDate,
    opts: { resync?: () => Promise<void>; windowDays?: number; tolerance?: number; now?: Date } = {},
): Promise<Reconciliation> {
    const windowDays = opts.windowDays ?? WINDOW_DAYS;
    const tolerance = opts.tolerance ?? TOLERANCE;
    let results = await check(db, modules, source, asOf, windowDays);
    const reloaded = new Set<string>();
    const first = results.filter((r) => differs(r, tolerance));
    if (first.length && opts.resync) {
        for (const r of first) {
            r.reload?.();
            reloaded.add(keyOf(r));
        }
        await opts.resync();
        results = await check(db, modules, source, asOf, windowDays);
    }
    const at = opts.now ?? new Date();
    const runAt = `${nowLocal(at)}.${String(at.getMilliseconds()).padStart(3, "0")}`;
    const out: ReconcileRow[] = results.map((r) => ({
        control: r.control,
        period: r.period,
        hub: r.hub,
        onec: r.onec,
        diff: r.hub - r.onec,
        ok: !differs(r, tolerance),
        reloaded: reloaded.has(keyOf(r)),
        note: r.note ?? "",
    }));
    transaction(db, () => {
        for (const r of out) {
            exec(
                db,
                `INSERT INTO reconciliations (run_at, control, period, hub, onec, diff, ok, reloaded, note)
                 VALUES (:runAt, :control, :period, :hub, :onec, :diff, :ok, :reloaded, :note)`,
                { runAt, ...r, ok: r.ok ? 1 : 0, reloaded: r.reloaded ? 1 : 0 },
            );
        }
    });
    return { runAt, ok: out.every((r) => r.ok), rows: out };
}

export function latestReconciliation(db: Db): Reconciliation | null {
    type R = { run_at: string; control: string; period: string; hub: number; onec: number; diff: number; ok: number; reloaded: number; note: string };
    const list = rows<R>(
        db,
        `SELECT run_at, control, period, hub, onec, diff, ok, reloaded, note FROM reconciliations
          WHERE run_at = (SELECT MAX(run_at) FROM reconciliations) ORDER BY id`,
    );
    if (!list.length) return null;
    const out = list.map((r) => ({ control: r.control, period: r.period, hub: r.hub, onec: r.onec, diff: r.diff, ok: r.ok === 1, reloaded: r.reloaded === 1, note: r.note }));
    return { runAt: list[0].run_at, ok: out.every((r) => r.ok), rows: out };
}
