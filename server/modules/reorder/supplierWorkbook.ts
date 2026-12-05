import "server-only";

import ExcelJS from "exceljs";

export type PricePer = "kg" | "pack" | "box";
export type SupplierSettings = { title: string; buyer: string; supplier: string; currency: string };
export type OrderRow = { no: number; code: string; article: string; item: string; barcode: string; packs: number; packsPerBox: number | null; kgPerPack: number | null; price: number | null; pricePer: PricePer };

const FONT = "Calibri";
const INK = "FF111827";
const TEXT = "FF374151";
const MUTED = "FF6B7280";
const HAIRLINE = "FFE5E7EB";
const HEAD_FILL = "FFF3F4F6";
const ACCENT = "FF2563EB";
const hair = { style: "thin" as const, color: { argb: HAIRLINE } };

const COLS: { header: string; width: number; align: "left" | "center" | "right" }[] = [
    { header: "No.", width: 6, align: "center" },
    { header: "Article", width: 10, align: "center" },
    { header: "Item", width: 56, align: "left" },
    { header: "Box barcode", width: 18, align: "center" },
    { header: "Packs", width: 11, align: "right" },
    { header: "Boxes", width: 10, align: "right" },
    { header: "Weight, kg", width: 12, align: "right" },
    { header: "Unit price", width: 12, align: "right" },
    { header: "Amount", width: 16, align: "right" },
];

export function lineAmount(l: OrderRow): number | null {
    if (l.price === null) return null;
    const basis = l.pricePer === "kg" ? (l.kgPerPack ? l.packs * l.kgPerPack : null) : l.pricePer === "box" ? (l.packsPerBox ? l.packs / l.packsPerBox : null) : l.packs;
    return basis === null ? null : basis * l.price;
}

const articleValue = (a: string) => (/^\d+$/.test(a) ? Number(a) : a || null);

export async function supplierWorkbook(lines: OrderRow[], o: { settings: SupplierSettings; supplier: string; orderNo: string; date: string; notes: string[] }): Promise<Uint8Array> {
    const wb = new ExcelJS.Workbook();
    wb.creator = "Glosspak Hub";
    const ws = wb.addWorksheet("Order", {
        views: [{ state: "frozen", ySplit: 8, showGridLines: false }],
        pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } },
        headerFooter: { oddFooter: "&L&8&K6B7280Glosspak&R&8&K6B7280Page &P of &N" },
    });
    ws.columns = COLS.map((c) => ({ width: c.width }));
    const font = (argb: string, extra: Partial<ExcelJS.Font> = {}): Partial<ExcelJS.Font> => ({ name: FONT, size: 10, color: { argb }, ...extra });
    const cur = o.settings.currency;
    const money = `#,##0.00 "${cur}"`;
    const set = (addr: string, value: ExcelJS.CellValue, f: Partial<ExcelJS.Font>, align: Partial<ExcelJS.Alignment> = {}) => {
        const c = ws.getCell(addr);
        c.value = value;
        c.font = f;
        c.alignment = { vertical: "middle", ...align };
    };

    ws.mergeCells("A1:I1");
    set("A1", "Purchase Order", font(INK, { size: 20, bold: true }));
    ws.getRow(1).height = 32;
    ws.mergeCells("A2:I2");
    set("A2", o.settings.title, font(MUTED, { size: 11 }));

    const info: [string, string, string, string | number][] = [
        ["Buyer", o.settings.buyer, "Order No.", o.orderNo],
        ["Supplier", o.supplier, "Date", o.date],
        ["Currency", cur, "Lines", lines.length],
    ];
    info.forEach(([k1, v1, k2, v2], i) => {
        const r = 4 + i;
        ws.mergeCells(`A${r}:B${r}`);
        ws.mergeCells(`E${r}:F${r}`);
        ws.mergeCells(`G${r}:I${r}`);
        set(`A${r}`, k1, font(MUTED));
        set(`C${r}`, v1, font(INK, { bold: true }));
        set(`E${r}`, k2, font(MUTED));
        set(`G${r}`, v2, font(INK, { bold: true }), { horizontal: "left" });
        ws.getRow(r).height = 18;
    });

    const head = 8;
    COLS.forEach((c, j) => {
        const cell = ws.getRow(head).getCell(j + 1);
        cell.value = c.header === "Unit price" || c.header === "Amount" ? `${c.header}, ${cur}` : c.header;
        cell.font = font(TEXT, { bold: true });
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEAD_FILL } };
        cell.alignment = { vertical: "middle", horizontal: c.align, wrapText: true };
        cell.border = { bottom: { style: "medium", color: { argb: ACCENT } } };
    });
    ws.getRow(head).height = 26;

    const first = head + 1;
    lines.forEach((l, i) => {
        const r = first + i;
        const boxes = l.packsPerBox ? l.packs / l.packsPerBox : null;
        const kg = l.kgPerPack ? l.packs * l.kgPerPack : null;
        const basisCol = l.pricePer === "kg" ? "G" : l.pricePer === "box" ? "F" : "E";
        const amount = lineAmount(l);
        const row = ws.getRow(r);
        row.values = [
            l.no,
            articleValue(l.article),
            l.item,
            l.barcode || null,
            l.packs,
            boxes === null ? null : { formula: `E${r}/${l.packsPerBox}`, result: boxes },
            kg === null ? null : { formula: `E${r}*${l.kgPerPack}`, result: kg },
            l.price,
            amount === null ? null : { formula: `${basisCol}${r}*H${r}`, result: amount },
        ];
        COLS.forEach((c, j) => {
            const cell = row.getCell(j + 1);
            cell.font = font(j === 2 ? INK : TEXT);
            cell.alignment = { vertical: "middle", horizontal: c.align, wrapText: j === 2 };
            cell.border = { bottom: hair };
        });
        row.getCell(1).font = font(MUTED);
        ws.getCell(`D${r}`).numFmt = "@";
        ws.getCell(`E${r}`).numFmt = "#,##0";
        ws.getCell(`F${r}`).numFmt = "#,##0.##";
        ws.getCell(`G${r}`).numFmt = "#,##0.##";
        ws.getCell(`H${r}`).numFmt = "#,##0.00";
        ws.getCell(`I${r}`).numFmt = money;
        row.height = 20;
    });

    const last = first + lines.length - 1;
    const t = last + 1;
    const sum = (col: string, vals: (number | null)[]) => {
        const known = vals.filter((v): v is number => v !== null);
        return known.length ? { formula: `SUM(${col}${first}:${col}${last})`, result: known.reduce((a, b) => a + b, 0) } : null;
    };
    ws.mergeCells(`A${t}:D${t}`);
    ws.getCell(`A${t}`).value = "Total";
    ws.getCell(`E${t}`).value = sum("E", lines.map((l) => l.packs));
    ws.getCell(`F${t}`).value = sum("F", lines.map((l) => (l.packsPerBox ? l.packs / l.packsPerBox : null)));
    ws.getCell(`G${t}`).value = sum("G", lines.map((l) => (l.kgPerPack ? l.packs * l.kgPerPack : null)));
    ws.getCell(`I${t}`).value = sum("I", lines.map(lineAmount));
    COLS.forEach((c, j) => {
        const cell = ws.getRow(t).getCell(j + 1);
        cell.font = font(j === 8 ? ACCENT : INK, { bold: true, size: j === 8 ? 11 : 10 });
        cell.alignment = { vertical: "middle", horizontal: j === 0 ? "right" : c.align };
        cell.border = { top: { style: "thin", color: { argb: INK } } };
    });
    ws.getRow(t).height = 24;
    ws.getCell(`E${t}`).numFmt = "#,##0";
    ws.getCell(`F${t}`).numFmt = "#,##0.##";
    ws.getCell(`G${t}`).numFmt = "#,##0.##";
    ws.getCell(`I${t}`).numFmt = money;

    let r = t + 2;
    const note = (text: string, bold = false) => {
        ws.mergeCells(`A${r}:I${r}`);
        set(`A${r}`, text, font(bold ? INK : MUTED, { bold }), { wrapText: true, vertical: "top" });
        r++;
    };
    note("Notes", true);
    for (const n of o.notes) note(n);
    note("Please confirm availability, unit prices and the shipping date for every line.");
    r += 2;
    ws.mergeCells(`A${r}:B${r}`);
    ws.mergeCells(`E${r}:F${r}`);
    ws.mergeCells(`G${r}:I${r}`);
    set(`A${r}`, "Prepared by", font(MUTED));
    set(`E${r}`, "Approved by", font(MUTED));
    for (const addr of [`C${r}`, `G${r}`]) ws.getCell(addr).border = { bottom: { style: "thin", color: { argb: MUTED } } };
    ws.getRow(r).height = 24;
    ws.pageSetup.printTitlesRow = `${head}:${head}`;
    ws.pageSetup.printArea = `A1:I${r}`;
    return new Uint8Array(await wb.xlsx.writeBuffer());
}
