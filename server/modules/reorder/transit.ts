import "server-only";

import ExcelJS from "exceljs";

import { LOCALES } from "@/server/core/auth";
import { daysBetween, today as localToday } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { translator } from "@/server/core/i18n";
import { pySum } from "@/server/core/round";
import { casefold, rows } from "@/server/core/sql";

import { pyFloat, pyG } from "./pyfmt";
import { NS, type ReorderWarning } from "./texts";

export const STAGES = ["iran", "road", "tashkent"] as const;
export type Stage = (typeof STAGES)[number];

export const COLUMNS = ["shipment", "code", "supplier", "name", ...STAGES, "eta", "note"] as const;
export type Column = (typeof COLUMNS)[number];

export const LEGACY_HEADERS: Readonly<Record<Column, string>> = {
    shipment: "Yuk №",
    code: "1C kodi",
    supplier: "Eron kodi",
    name: "Nomi",
    iran: "Eronda omborda",
    road: "Yo'lda",
    tashkent: "Toshkentga keldi (1C'ga kirim qilinmagan)",
    eta: "Kutilgan sana",
    note: "Izoh",
};
export const LEGACY_SHEET = "Yo'ldagi tovar";
export const MAX_ROWS = 5000;

export function headerLabel(t: (key: string) => string, col: Column): string {
    return (STAGES as readonly string[]).includes(col) ? t(`${NS}.stage.${col}`) : t(`${NS}.template.col.${col}`);
}

export class TransitFileError extends HubError {
    constructor(message: string, code: string, params: Record<string, unknown> = {}) {
        super(message, code, params);
        this.name = "TransitFileError";
    }
}

export function supplierCode(name: string): string {
    const last = (name ?? "").trim().split(/\s+/).pop() ?? "";
    return /^\d/.test(last) ? last : "";
}

export type IranProductRow = { key: string; code: string; name: string };

export function iranProducts(db: Db): IranProductRow[] {
    return rows<IranProductRow>(
        db,
        "SELECT p.key, p.code, p.name FROM products p JOIN reorder_products rp ON rp.product_key = p.key ORDER BY p.name",
    );
}

export type TransitImport = { id: number; importedAt: string; filename: string; username: string; rows: number; products: number; totalQty: number };

export function latestImport(db: Db): TransitImport | null {
    return (
        rows<TransitImport>(
            db,
            `SELECT id, imported_at AS importedAt, filename, username, rows, products, total_qty AS totalQty
             FROM in_transit_imports ORDER BY id DESC LIMIT 1`,
        )[0] ?? null
    );
}

export type Line = { productKey: string; code: string; name: string; stage: Stage; qty: number; eta: string | null; note: string; shipmentId: number | null };
export type Unmatched = { row: number; code: "ambiguous_supplier" | "not_found"; value: string };
export type Parsed = { lines: Line[]; unmatched: Unmatched[] };

export const parsedProducts = (p: Parsed) => new Set(p.lines.map((l) => l.productKey)).size;
export const parsedTotal = (p: Parsed) => pySum(p.lines.map((l) => l.qty));

export function parsedByStage(p: Parsed): Record<Stage, number> {
    const out: Record<Stage, number> = { iran: 0, road: 0, tashkent: 0 };
    for (const l of p.lines) out[l.stage] += l.qty;
    return out;
}

export function unmatchedText(u: Unmatched): string {
    return u.code === "ambiguous_supplier"
        ? `${u.row}-qator: Eron kodi '${u.value}' bir nechta mahsulotda bor - 1C kodini yozing`
        : `${u.row}-qator: '${u.value}' Koala (Eron) mahsulotlari orasida topilmadi`;
}

function plain(v: ExcelJS.CellValue): unknown {
    if (v === null || v === undefined || v instanceof Date || typeof v !== "object") return v ?? null;
    if ("result" in v) return plain((v.result ?? null) as ExcelJS.CellValue);
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("text" in v) return plain(v.text as ExcelJS.CellValue);
    if ("error" in v) return v.error;
    return null;
}

function pyStr(v: unknown): string {
    if (v instanceof Date) return `${v.toISOString().slice(0, 10)} ${v.toISOString().slice(11, 19)}`;
    if (typeof v === "boolean") return v ? "True" : "False";
    return String(v);
}

const norm = (v: unknown) => casefold(pyStr(v || "").replace(/\s+/g, " ").trim());
const text = (v: unknown) => (v === null || v === undefined ? "" : pyStr(v).trim());

const where = (row: number, column: Column) => `${row}-qator, «${LEGACY_HEADERS[column]}»`;

function qty(v: unknown, row: number, column: Column): number {
    if (v === null || v === "") return 0;
    let q: number;
    if (typeof v === "number" || typeof v === "boolean") q = Number(v);
    else {
        const s = pyStr(v).replace(/ /g, "").replace(/ /g, "").replace(/,/g, ".");
        const parsed = s ? pyFloat(s) : 0;
        if (parsed === null) throw new TransitFileError(`${where(row, column)}: '${pyStr(v)}' son emas`, "transit_not_number", { row, column, value: pyStr(v) });
        q = parsed;
    }
    if (q < 0) throw new TransitFileError(`${where(row, column)}: miqdor manfiy (${pyG(q)})`, "transit_negative", { row, column, qty: q });
    return q;
}

const DATE_FORMATS: [RegExp, (m: RegExpExecArray) => [string, string, string]][] = [
    [/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/, (m) => [m[3], m[2], m[1]]],
    [/^(\d{4})-(\d{1,2})-(\d{1,2})$/, (m) => [m[1], m[2], m[3]]],
    [/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/, (m) => [m[3], m[2], m[1]]],
];

function date(v: unknown, row: number): string | null {
    if (v === null || v === "") return null;
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    const s = pyStr(v).trim();
    for (const [re, ymd] of DATE_FORMATS) {
        const m = re.exec(s);
        if (!m) continue;
        const [y, mo, d] = ymd(m).map(Number);
        const dt = new Date(Date.UTC(y, mo - 1, d));
        if (dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d) return dt.toISOString().slice(0, 10);
    }
    throw new TransitFileError(`${where(row, "eta")}: '${pyStr(v)}' sana emas (KK.OO.YYYY)`, "transit_not_date", { row, column: "eta", value: pyStr(v) });
}

function shipmentNo(v: unknown, row: number): number | null {
    if (v === null || v === "") return null;
    const s = pyStr(v).replace(/^№\s*/, "").trim();
    if (!s) return null;
    const n = Number(s);
    if (!Number.isInteger(n) || n <= 0) throw new TransitFileError(`${where(row, "shipment")}: '${pyStr(v)}' yuk raqami emas`, "transit_not_number", { row, column: "shipment", value: pyStr(v) });
    return n;
}

function headerAliases(): Map<string, Column> {
    const out = new Map<string, Column>(COLUMNS.map((c) => [norm(LEGACY_HEADERS[c]), c]));
    for (const locale of LOCALES) {
        const t = translator(locale);
        for (const c of COLUMNS) out.set(norm(headerLabel(t, c)), c);
    }
    return out;
}

function sheetNames(): string[] {
    return [LEGACY_SHEET, ...LOCALES.map((l) => translator(l)(`${NS}.template.sheet`))];
}

export async function parseTransit(db: Db, data: Uint8Array): Promise<Parsed> {
    const wb = new ExcelJS.Workbook();
    try {
        await wb.xlsx.load(data as unknown as ExcelJS.Buffer);
    } catch {
        throw new TransitFileError("Fayl o'qilmadi: .xlsx (Excel) shablon kerak", "transit_unreadable");
    }
    const names = sheetNames();
    const ws = wb.worksheets.find((s) => names.includes(s.name)) ?? wb.worksheets[0];
    if (!ws) throw new TransitFileError("Fayl o'qilmadi: .xlsx (Excel) shablon kerak", "transit_unreadable");
    const width = ws.columnCount;
    const cells = (n: number) => {
        const v = ws.getRow(n).values as ExcelJS.CellValue[];
        return Array.from({ length: width }, (_, i) => plain(v[i + 1]));
    };

    const wanted = headerAliases();
    let cols = new Map<Column, number>();
    let n = 0;
    while (n < Math.min(10, ws.rowCount)) {
        const found = new Map<Column, number>();
        cells(++n).forEach((v, i) => wanted.has(norm(v)) && found.set(wanted.get(norm(v))!, i));
        if (found.has("code") || found.has("supplier")) {
            cols = found;
            break;
        }
    }
    if (!cols.size) {
        throw new TransitFileError(`Sarlavha topilmadi: shablondagi «${LEGACY_HEADERS.code}» ustuni kerak. Shablonni qayta yuklab oling.`, "transit_no_header");
    }
    const stageCols = STAGES.filter((s) => cols.has(s)).map((s) => [s, cols.get(s)!] as const);
    if (!stageCols.length) {
        throw new TransitFileError(`Miqdor ustunlari topilmadi: ${STAGES.map((s) => LEGACY_HEADERS[s]).join(", ")}`, "transit_no_stage_columns");
    }

    const products = iranProducts(db);
    const byCode = new Map(products.map((p) => [casefold(p.code.trim()), p]));
    const bySupplier = new Map<string, IranProductRow[]>();
    for (const p of products) {
        const sc = supplierCode(p.name);
        if (sc) bySupplier.set(casefold(sc), [...(bySupplier.get(casefold(sc)) ?? []), p]);
    }

    const out: Parsed = { lines: [], unmatched: [] };
    while (n < ws.rowCount) {
        const row = cells(++n);
        if (n > MAX_ROWS) throw new TransitFileError(`Juda ko'p qator (>${MAX_ROWS})`, "transit_too_many_rows", { max: MAX_ROWS });
        const cell = (c: Column) => (cols.has(c) ? row[cols.get(c)!] : null);
        const qtys = stageCols.map(([s, i]) => [s, qty(row[i], n, s)] as const);
        if (!qtys.some(([, q]) => q)) continue;
        const code = text(cell("code"));
        const sup = text(cell("supplier"));
        let p = code ? byCode.get(casefold(code)) : undefined;
        if (!p && sup) {
            const cands = bySupplier.get(casefold(sup)) ?? [];
            if (cands.length > 1) {
                out.unmatched.push({ row: n, code: "ambiguous_supplier", value: sup });
                continue;
            }
            p = cands[0];
        }
        if (!p) {
            out.unmatched.push({ row: n, code: "not_found", value: code || sup || "?" });
            continue;
        }
        const eta = date(cell("eta"), n);
        const note = Array.from(text(cell("note"))).slice(0, 255).join("");
        const shipmentId = shipmentNo(cell("shipment"), n);
        for (const [stage, q] of qtys) if (q) out.lines.push({ productKey: p.key, code: p.code, name: p.name, stage, qty: q, eta, note, shipmentId });
    }
    return out;
}

export function importNote(db: Db, staleDays: number, today: string = localToday()): ReorderWarning[] {
    const imp = latestImport(db);
    if (!imp) return [];
    const age = daysBetween(imp.importedAt.slice(0, 10), today);
    const out: ReorderWarning[] = [
        { code: "transit_import", at: imp.importedAt, file: imp.filename, products: imp.products, total: imp.totalQty },
    ];
    if (age > staleDays) out.push({ code: "transit_stale", days: age });
    return out;
}
