import "server-only";

import ExcelJS from "exceljs";

import { nowLocal, parseDate } from "./dates";

export const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export type ColKind = "int" | "money" | "dec" | "ratio" | "pct" | "date" | "text";
export type Col = [key: string, header: string, kind: ColKind];

const FMT: Record<ColKind, string> = { int: "#,##0", money: "#,##0.00", dec: "0.0", ratio: "0.000", pct: "0.0%", date: "DD.MM.YYYY", text: "@" };

function cell(value: unknown, kind: ColKind): unknown {
    if (value === null || value === undefined) return null;
    if (kind === "date") {
        const d = value instanceof Date ? value.toISOString().slice(0, 10) : parseDate(String(value).slice(0, 10));
        return new Date(`${d}T00:00:00Z`);
    }
    return value;
}

function columnLetter(n: number): string {
    let s = "";
    for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
    return s;
}

export async function writeXlsx(title: string, cols: Col[], rows: Record<string, unknown>[]): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(title.slice(0, 31), { views: [{ state: "frozen", ySplit: 1 }] });
    ws.addRow(cols.map(([, h]) => h));
    ws.getRow(1).eachCell((c) => {
        c.font = { bold: true };
        c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F0FE" } };
    });
    for (const row of rows) ws.addRow(cols.map(([k, , kind]) => cell(row[k], kind)));
    cols.forEach(([key, header, kind], i) => {
        const col = ws.getColumn(i + 1);
        col.eachCell({ includeEmpty: false }, (c, rowNumber) => {
            if (rowNumber > 1) c.numFmt = FMT[kind];
        });
        const width = Math.max(header.length, ...rows.slice(0, 200).map((r) => String(r[key] || "").length));
        col.width = Math.min(Math.max(width + 2, 8), 60);
    });
    if (cols.length) ws.autoFilter = { from: "A1", to: `${columnLetter(cols.length)}${Math.max(rows.length + 1, 1)}` };
    return Buffer.from(await wb.xlsx.writeBuffer());
}

export type Sheet = { name: string; cols: Col[]; rows: Record<string, unknown>[] };

export async function writeBook(sheets: Sheet[], o: { title: string; notes?: string[]; notesName?: string }): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    if (o.notes?.length) {
        const ws = wb.addWorksheet((o.notesName ?? "Izoh").slice(0, 31));
        ws.addRow([o.title]).font = { bold: true, size: 14 };
        ws.addRow([]);
        for (const line of o.notes) ws.addRow([line]);
        ws.getColumn(1).width = Math.min(Math.max(o.title.length, ...o.notes.map((l) => l.length), 20) + 2, 120);
    }
    for (const s of sheets) {
        const ws = wb.addWorksheet(s.name.slice(0, 31), { views: [{ state: "frozen", ySplit: 1 }] });
        ws.addRow(s.cols.map(([, h]) => h));
        ws.getRow(1).eachCell((c) => {
            c.font = { bold: true };
            c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F0FE" } };
        });
        for (const row of s.rows) ws.addRow(s.cols.map(([k, , kind]) => cell(row[k], kind)));
        s.cols.forEach(([key, header, kind], i) => {
            const col = ws.getColumn(i + 1);
            col.eachCell({ includeEmpty: false }, (c, rowNumber) => {
                if (rowNumber > 1) c.numFmt = FMT[kind];
            });
            const width = Math.max(header.length, ...s.rows.slice(0, 200).map((r) => String(r[key] ?? "").length));
            col.width = Math.min(Math.max(width + 2, 8), 60);
        });
        if (s.cols.length) ws.autoFilter = { from: "A1", to: `${columnLetter(s.cols.length)}${Math.max(s.rows.length + 1, 1)}` };
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function xlsxResponse(stem: string, title: string, cols: Col[], rows: Record<string, unknown>[]): Promise<Response> {
    const name = `${stem}_${nowLocal().slice(0, 10)}.xlsx`;
    const body = new Uint8Array(await writeXlsx(title, cols, rows));
    return new Response(body, { headers: { "Content-Type": XLSX, "Content-Disposition": `attachment; filename="${name}"` } });
}
