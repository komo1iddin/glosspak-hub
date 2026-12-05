import "server-only";

import ExcelJS from "exceljs";

import type { Locale } from "@/server/core/auth";
import type { Db } from "@/server/core/db";
import { translator } from "@/server/core/i18n";
import { rows } from "@/server/core/sql";

import { LEGACY_STAGE, type ShipmentStage } from "./shipments";
import { NS } from "./texts";
import { COLUMNS, headerLabel, iranProducts, STAGES, supplierCode, type Stage } from "./transit";

const HEAD = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F0FE" } } as const;
const FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF8E1" } } as const;
const WIDTHS = [8, 14, 10, 70, 16, 12, 22, 14, 30];
const INFO = ["1", null, "2", "3", "4", "5", "6", null, "7"] as const;

const utcDate = (iso: string) => new Date(`${iso}T00:00:00Z`);

export async function transitTemplate(db: Db, locale: Locale): Promise<Buffer> {
    const t = translator(locale);
    type Open = { id: number; stage: ShipmentStage; eta: string | null; note: string; product_key: string; code: string; name: string; qty: number };
    const open = rows<Open>(
        db,
        `SELECT s.id, s.stage, s.eta, s.note, l.product_key, p.code, p.name, l.qty
         FROM reorder_shipments s JOIN reorder_shipment_lines l ON l.shipment_id = s.id JOIN products p ON p.key = l.product_key
         WHERE s.closed_by IS NULL ORDER BY s.id, p.name`,
    );
    const busy = new Set(open.map((r) => r.product_key));

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(t(`${NS}.template.sheet`).slice(0, 31), { views: [{ state: "frozen", xSplit: 4, ySplit: 1 }] });
    ws.addRow(COLUMNS.map((c) => headerLabel(t, c)));
    ws.getRow(1).eachCell((c, i) => {
        const col = COLUMNS[i - 1];
        c.font = { bold: true };
        c.fill = (STAGES as readonly string[]).includes(col) || col === "eta" || col === "note" ? FILL : HEAD;
    });
    for (const r of open) {
        const col = LEGACY_STAGE[r.stage] === "ordered" ? "iran" : LEGACY_STAGE[r.stage];
        const qtys = STAGES.map((s: Stage) => (s === col ? r.qty : null));
        ws.addRow([r.id, r.code, supplierCode(r.name), r.name, ...qtys, r.eta ? utcDate(r.eta) : null, r.note || null]);
    }
    for (const p of iranProducts(db)) {
        if (!busy.has(p.key)) ws.addRow([null, p.code, supplierCode(p.name), p.name, null, null, null, null, null]);
    }
    const n = ws.rowCount;
    WIDTHS.forEach((w, i) => (ws.getColumn(i + 1).width = w));
    for (let r = 2; r <= n; r++) {
        for (const c of [5, 6, 7]) ws.getCell(r, c).numFmt = "#,##0";
        ws.getCell(r, 8).numFmt = "DD.MM.YYYY";
    }
    const validation: ExcelJS.DataValidation = {
        type: "decimal",
        operator: "greaterThanOrEqual",
        formulae: [0],
        allowBlank: true,
        showErrorMessage: true,
        error: t(`${NS}.template.validation`),
    };
    for (let r = 2; r <= Math.max(n, 2); r++) for (const c of [5, 6, 7]) ws.getCell(r, c).dataValidation = validation;
    ws.autoFilter = { from: "A1", to: `I${n}` };

    const info = wb.addWorksheet(t(`${NS}.template.infoSheet`).slice(0, 31));
    for (const k of INFO) info.addRow([k === null ? "" : t(`${NS}.template.info.${k}`)]);
    info.getColumn(1).width = 110;
    return Buffer.from(await wb.xlsx.writeBuffer());
}

export function templateFilename(today: string): string {
    return `yoldagi_tovar_shablon_${today}.xlsx`;
}
