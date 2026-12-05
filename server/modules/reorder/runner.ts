import "server-only";

import { join, resolve as resolvePath } from "node:path";

import { DEFAULT_LOCALE, type Locale } from "@/server/core/auth";
import type { Db } from "@/server/core/db";
import { one } from "@/server/core/sql";
import { resolve as resolveOrgs } from "@/server/modules/base";

import type { ReorderResult } from "./engine";
import { reorderReport, reportFilename, writeReorderReport } from "./report";
import { rulesFromSnapshot, type ReorderRules } from "./rules";
import { deleteRun, latestRun, NoDataError, pruneSameDay, runReorder, runResults, setReportPath, type ReorderRun } from "./service";
import type { ReorderWarning } from "./texts";
import { importNote } from "./transit";

export const JOB_LOCALE: Locale = DEFAULT_LOCALE;

export type Calculated = { run: ReorderRun; results: ReorderResult[]; warnings: ReorderWarning[]; path: string | null };

export async function calculate(
    db: Db,
    asOf: string,
    rules: ReorderRules,
    opts: { reportsDir: string | null; out?: string; locale?: Locale },
): Promise<Calculated> {
    const { run, results, warnings } = runReorder(db, asOf, rules);
    let path: string | null = null;
    if (opts.out || opts.reportsDir) {
        path = opts.out ? resolvePath(  opts.out) : join(  opts.reportsDir!, reportFilename(asOf, run.id));
        try {
            await writeReorderReport(path, { results, months: run.months, asOf, rules, warnings, locale: opts.locale ?? JOB_LOCALE });
        } catch (exc) {
            deleteRun(db, run.id);
            throw exc;
        }
        setReportPath(db, run.id, path);
        run.reportPath = path;
    }
    pruneSameDay(db, run, opts.reportsDir);
    return { run, results, warnings, path };
}

export type Rerun =
    | { recalculated: true; runId: number; asOf: string }
    | { recalculated: false; reason: "no_run" | "reorder_no_stock" | "reorder_no_consumption"; message: string };

export async function rerunLatest(db: Db, rules: ReorderRules, reportsDir: string | null, locale: Locale = JOB_LOCALE): Promise<Rerun> {
    const last = latestRun(db);
    if (!last) return { recalculated: false, reason: "no_run", message: "Hisob hali yo'q - keyingi hub run'da hisobga olinadi." };
    try {
        const { run } = await calculate(db, last.asOf, rules, { reportsDir, locale });
        return { recalculated: true, runId: run.id, asOf: last.asOf };
    } catch (exc) {
        if (exc instanceof NoDataError) return { recalculated: false, reason: exc.code as "reorder_no_stock" | "reorder_no_consumption", message: exc.message };
        throw exc;
    }
}

export function rerunText(r: Rerun): string {
    if (r.recalculated) return `Buyurtma qayta hisoblandi (hisob #${r.runId}, ${r.asOf.slice(8, 10)}.${r.asOf.slice(5, 7)}.${r.asOf.slice(0, 4)}).`;
    return r.message;
}

function savedWarnings(db: Db, run: ReorderRun, rules: ReorderRules): ReorderWarning[] {
    const out: ReorderWarning[] = [];
    const missing = resolveOrgs(db, [...rules.organizations])[1];
    if (missing.length) out.push({ code: "orgs_missing", names: missing });
    const stockDate = one<string>(db, "SELECT MAX(as_of) FROM stock_snapshots WHERE as_of <= :asOf", { asOf: run.asOf });
    if (stockDate && stockDate !== run.asOf) out.push({ code: "stock_date", stockDate, asOf: run.asOf });
    if (rules.subtractInTransit) out.push(...importNote(db, rules.inTransitStaleDays, run.asOf));
    return out;
}

export async function latestReport(db: Db, locale: Locale): Promise<{ filename: string; body: Buffer } | null> {
    const run = latestRun(db);
    if (!run) return null;
    const rules = rulesFromSnapshot(run.rules);
    const body = await reorderReport({
        results: runResults(db, run.id),
        months: run.months,
        asOf: run.asOf,
        rules,
        warnings: savedWarnings(db, run, rules),
        locale,
    });
    return { filename: reportFilename(run.asOf, run.id), body };
}
