import "server-only";

import ExcelJS from "exceljs";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { Locale } from "@/server/core/auth";
import { addDays } from "@/server/core/dates";
import { translator, type Translate } from "@/server/core/i18n";
import { pyRound, pySum } from "@/server/core/round";

import { STATUSES, type ReorderResult } from "./engine";
import { pyFixed } from "./pyfmt";
import { leadTimeFast, leadTimeTypical, type ReorderRules } from "./rules";
import { notesText, NS, statusLabel, warningText, type ReorderWarning } from "./texts";

const STATUS_FILL: Record<(typeof STATUSES)[number], string> = {
    KECHIKKAN: "FFF8D7DA",
    HOZIR_BUYURTMA: "FFFDE2C4",
    REJADA: "FFFFF3C4",
    YETARLI: "FFD9EED9",
    SOTUV_YOQ: "FFE7E7E7",
};
const THIN = { style: "thin", color: { argb: "FFC8CDD3" } } as const;
const BORDER = { left: THIN, right: THIN, top: THIN, bottom: THIN };
const NUM = "#,##0";
const DEC = "#,##0.0";
const DATE = "DD.MM.YYYY";

const utcDate = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`) : null);
const fill = (argb: string) => ({ type: "pattern", pattern: "solid", fgColor: { argb } }) as const;

function monthLabel(t: Translate, iso: string): string {
    return `${t(`${NS}.month.${Number(iso.slice(5, 7))}`)} ${iso.slice(0, 4)}`;
}

export type ReportInput = {
    results: readonly ReorderResult[];
    months: readonly string[];
    asOf: string;
    rules: ReorderRules;
    warnings?: readonly ReorderWarning[];
    locale: Locale;
};

function linesSheet(ws: ExcelJS.Worksheet, t: Translate, { results, months, rules }: ReportInput): void {
    const pct = pyRound(rules.bufferPct * 100);
    const c = (k: string, v?: Record<string, string | number>) => t(`${NS}.report.col.${k}`, v);
    const headers = [
        c("status"),
        c("code"),
        c("name"),
        ...months.map((m) => monthLabel(t, m)),
        c("maxMonth"),
        c("target", { months: rules.coverageMonths }),
        c("stock"),
        c("inTransit"),
        c("netNeed"),
        c("order", { pct }),
        c("daily"),
        c("cover"),
        c("stockout"),
        c("deadline"),
        c("note"),
    ];
    ws.addRow(headers);
    ws.getRow(1).eachCell((cell) => {
        cell.fill = fill("FF1F3A5F");
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        cell.border = BORDER;
        cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    });
    ws.getRow(1).height = 32;

    const nM = months.length;
    const first = 4;
    for (const r of results) {
        const row = ws.addRow([
            statusLabel(t, r.status),
            r.code,
            r.name,
            ...r.monthly,
            r.maxMonth,
            r.targetQty,
            r.stock,
            r.inTransit,
            r.netNeed,
            r.orderQty,
            r.dailyRate,
            r.coverDays,
            utcDate(r.stockoutDate),
            utcDate(r.orderDeadline),
            notesText(t, r.notes),
        ]);
        for (let col = 1; col <= headers.length; col++) {
            const cell = row.getCell(col);
            cell.border = BORDER;
            cell.alignment = { vertical: "top", wrapText: col === 3 || col === headers.length };
        }
        row.getCell(1).fill = fill(STATUS_FILL[r.status]);
        for (let col = first; col < first + nM + 6; col++) row.getCell(col).numFmt = NUM;
        row.getCell(first + nM + 5).font = { bold: true };
        row.getCell(first + nM + 6).numFmt = DEC;
        row.getCell(first + nM + 7).numFmt = "0";
        row.getCell(first + nM + 8).numFmt = DATE;
        row.getCell(first + nM + 9).numFmt = DATE;
    }
    const widths = [16, 14, 42, ...months.map(() => 12), 12, 13, 12, 10, 12, 14, 11, 10, 13, 14, 60];
    widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
    ws.views = [{ state: "frozen", xSplit: 3, ySplit: 1 }];
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(ws.rowCount, 1), column: headers.length } };
    ws.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "1:1" };
}

function summarySheet(ws: ExcelJS.Worksheet, t: Translate, { results, months, asOf, rules, warnings = [] }: ReportInput): void {
    const s = (k: string, v?: Record<string, string | number>) => t(`${NS}.report.summary.${k}`, v);
    const urgent = results.filter((r) => r.status === "KECHIKKAN" || r.status === "HOZIR_BUYURTMA");
    const sum = (xs: readonly ReorderResult[]) => pySum(xs.map((r) => r.orderQty));
    const dmy = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
    const noTransit = rules.subtractInTransit ? "" : "NoTransit";
    const k = pyFixed(1 + rules.bufferPct, 2);
    const formula =
        rules.bufferMode === "net"
            ? s(`formulaNet${noTransit}`, { months: rules.coverageMonths, k })
            : s(`formulaGross${noTransit}`, { months: rules.coverageMonths, k });

    const rowsOut: [string | null, unknown][] = [
        [s("title"), null],
        [null, null],
        [s("asOf"), utcDate(asOf)],
        [s("period"), `${monthLabel(t, months[0])} - ${monthLabel(t, months[months.length - 1])}`],
        [s("arrival"), `${dmy(addDays(asOf, leadTimeFast(rules)))} - ${dmy(addDays(asOf, leadTimeTypical(rules)))}`],
        [null, null],
        [s("statuses"), null],
        ...STATUSES.map((st) => [statusLabel(t, st), results.filter((r) => r.status === st).length] as [string, number]),
        [s("urgentCount"), urgent.length],
        [s("urgentQty"), sum(urgent)],
        [s("totalQty"), sum(results)],
        [null, null],
        [s("rule"), null],
        [s("formula"), formula],
        [s("productionStart"), `${rules.productionStartMin}-${rules.productionStartMax}`],
        [s("readyMax"), rules.productionReadyMax],
        [s("transport"), `${rules.transportFast}-${rules.transportTypical}`],
        [s("leadTotal"), `${leadTimeFast(rules)}-${leadTimeTypical(rules)}`],
        [s("reviewBuffer"), rules.reviewBufferDays],
        [s("daily"), s("dailyValue", { days: rules.daysPerMonth })],
    ];
    if (warnings.length) rowsOut.push([null, null], [s("warnings"), null], ...warnings.map((w) => ["-", warningText(t, w)] as [string, string]));

    for (const [label, value] of rowsOut) {
        const row = ws.addRow([label, value]);
        if (value instanceof Date) row.getCell(2).numFmt = DATE;
        if (typeof value === "number") {
            row.getCell(2).numFmt = NUM;
            row.getCell(2).alignment = { horizontal: "left" };
        }
        if (value === null && label) row.getCell(1).font = { bold: true };
    }
    ws.getCell("A1").font = { bold: true, size: 14 };
    ws.getColumn(1).width = 44;
    ws.getColumn(2).width = 60;
}

export async function reorderReport(input: ReportInput): Promise<Buffer> {
    const t = translator(input.locale);
    const wb = new ExcelJS.Workbook();
    linesSheet(wb.addWorksheet(t(`${NS}.report.sheetLines`).slice(0, 31)), t, input);
    summarySheet(wb.addWorksheet(t(`${NS}.report.sheetSummary`).slice(0, 31)), t, input);
    return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function writeReorderReport(path: string, input: ReportInput): Promise<string> {
    mkdirSync(  dirname(path), { recursive: true });
    writeFileSync(  path, await reorderReport(input));
    return path;
}

export function reportFilename(asOf: string, runId: number): string {
    return `eron_buyurtma_${asOf}_run${runId}.xlsx`;
}
