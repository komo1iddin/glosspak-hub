import "server-only";

import { nowLocal } from "@/server/core/dates";
import { HubError } from "@/server/core/errors";
import type { AgentTool, ToolContext, ToolDocument } from "@/server/core/registry";
import { loadModuleConfig, readCsv } from "@/server/core/settings";
import { rows } from "@/server/core/sql";

import { lineAmount, supplierWorkbook, type OrderRow, type PricePer, type SupplierSettings } from "./supplierWorkbook";

export { lineAmount, supplierWorkbook, type OrderRow, type SupplierSettings } from "./supplierWorkbook";

export const SUPPLIER_TOOL = "make_supplier_order";

export type CatalogItem = { code: string; item: string; barcode: string; packsPerBox: number | null; kgPerPack: number | null; priceUsd: number | null; pricePer: PricePer };

const num = (v: string | undefined): number | null => {
    if (!v?.trim()) return null;
    const n = Number(v.replace(",", "."));
    return Number.isFinite(n) && n > 0 ? n : null;
};

export function parseCatalog(list: readonly Record<string, string>[]): Map<string, CatalogItem> {
    const out = new Map<string, CatalogItem>();
    for (const r of list) {
        if (!r.code) continue;
        const per = (r.price_per || "kg").trim().toLowerCase();
        if (per !== "kg" && per !== "pack" && per !== "box") throw new HubError(`supplier_catalog.csv: price_per - kg | pack | box, berilgan: ${r.price_per}`, "config");
        out.set(r.code, { code: r.code, item: r.item ?? "", barcode: r.barcode ?? "", packsPerBox: num(r.packs_per_box), kgPerPack: num(r.kg_per_pack), priceUsd: num(r.price_usd), pricePer: per });
    }
    return out;
}

export const loadCatalog = () => parseCatalog(readCsv("modules/reorder/supplier_catalog.csv"));

export function loadSupplierSettings(): SupplierSettings {
    const raw = (loadModuleConfig("reorder").supplier_order ?? {}) as Record<string, unknown>;
    const s = (k: string, d: string) => (typeof raw[k] === "string" ? (raw[k] as string) : d);
    return { title: s("title", "ORDER Uzbekistan - LLC “Glosspak”"), buyer: s("buyer", "LLC “Glosspak”, Uzbekistan"), supplier: s("supplier", ""), currency: s("currency", "USD") };
}

export const article = (name: string) => /(\d{4}(?:\/\d+)?)\s*$/.exec(name.trim())?.[1] ?? "";

const round2 = (n: number) => Math.round(n * 100) / 100;

export async function supplierOrder(ctx: Pick<ToolContext, "db">, args: Record<string, unknown>, o: { catalog?: Map<string, CatalogItem>; settings?: SupplierSettings; now?: Date } = {}): Promise<ToolDocument> {
    const input = Array.isArray(args.lines) ? (args.lines as { code?: unknown; qty?: unknown; name_en?: unknown }[]) : [];
    const merged = new Map<string, number>();
    const english = new Map<string, string>();
    for (const l of input) {
        const code = String(l.code ?? "").trim();
        const qty = Number(l.qty);
        if (!code || !Number.isFinite(qty) || qty <= 0) continue;
        merged.set(code, (merged.get(code) ?? 0) + Math.round(qty));
        if (typeof l.name_en === "string" && l.name_en.trim()) english.set(code, l.name_en.trim().slice(0, 200));
    }
    if (!merged.size) throw new HubError("lines: kamida bitta qator kerak (code - 1C kodi, qty > 0, pachka)", "tool");
    const codes = [...merged.keys()];
    const names = new Map(rows<{ code: string; name: string }>(ctx.db, `SELECT code, name FROM products WHERE code IN (${codes.map((_, i) => `:c${i}`).join(",")})`, Object.fromEntries(codes.map((c, i) => [`c${i}`, c]))).map((p) => [p.code, p.name]));
    const unknown = codes.filter((c) => !names.has(c));
    if (unknown.length) throw new HubError(`noma'lum 1C kodlari: ${unknown.join(", ")} (kodni v_reorder_latest.kod dan oling)`, "tool");

    const catalog = o.catalog ?? loadCatalog();
    const settings = o.settings ?? loadSupplierSettings();
    const lines: OrderRow[] = codes.map((code, i) => {
        const c = catalog.get(code);
        const name = names.get(code)!;
        return { no: i + 1, code, article: article(name), item: c?.item || english.get(code) || name, barcode: c?.barcode ?? "", packs: merged.get(code)!, packsPerBox: c?.packsPerBox ?? null, kgPerPack: c?.kgPerPack ?? null, price: c?.priceUsd ?? null, pricePer: c?.pricePer ?? "kg" };
    });
    const day = nowLocal(o.now ?? new Date()).slice(0, 10);
    const orderNo = String(args.order_no ?? "").trim() || `GP-KOALA-${day.replaceAll("-", "")}`;
    const supplier = String(args.supplier ?? "").trim() || settings.supplier;
    const notes = String(args.notes ?? "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const bytes = await supplierWorkbook(lines, { settings, supplier, orderNo, date: day.split("-").reverse().join("."), notes });

    const amounts = lines.map(lineAmount);
    const kgs = lines.map((l) => (l.kgPerPack ? l.packs * l.kgPerPack : null));
    return {
        kind: "document",
        title: `Order ${supplier || "Koala"} ${day}`,
        bytes,
        result: {
            order_no: orderNo,
            lines: lines.length,
            packs_total: lines.reduce((a, l) => a + l.packs, 0),
            kg_total: kgs.every((v) => v !== null) ? round2(kgs.reduce((a, b) => a + (b ?? 0), 0)) : null,
            amount_total: amounts.every((v) => v !== null) ? round2(amounts.reduce((a, b) => a + (b ?? 0), 0)) : null,
            currency: settings.currency,
            russian_names: lines.filter((l) => !catalog.get(l.code)?.item && !english.has(l.code)).map((l) => l.code),
            english_from_ai: lines.filter((l) => !catalog.get(l.code)?.item && english.has(l.code)).map((l) => l.code),
            missing_barcode: lines.filter((l) => !l.barcode).length,
            missing_weight: lines.filter((l) => l.kgPerPack === null).length,
            missing_price: lines.filter((l) => l.price === null).length,
            catalog_file: "config/modules/reorder/supplier_catalog.csv",
        },
    };
}

export function supplierTool(): AgentTool {
    return {
        kind: "tool",
        name: SUPPLIER_TOOL,
        description:
            "Make the Koala purchase order FOR THE SUPPLIER (Iran) as an English .xlsx in the supplier's template: item, box " +
            "barcode, packs, boxes, weight in kg, unit price and amount with formulas, totals and signature lines. It is NOT the " +
            "internal list for Glosspak (use make_excel for that: stock, sales, sums in so'm). Use it when the reader asks for an " +
            "order / list / file to send to the supplier or to Iran. `lines`: 1C product code (kod) and quantity in 1C units " +
            "(packs) - take them from the latest approved or reviewed order in v_reorder_orders (buyurtma_miqdori), or, if the " +
            "reader asks for the current calculation, from v_reorder_latest (buyurtma > 0); never invent quantities. Names, " +
            "barcodes, weights and prices come from the supplier catalog. The supplier reads English: for every line give `name_en` " +
            "- the 1C name (nomi) translated to English the way a packaging supplier writes it: brand, product type, color, size " +
            "in cm, pcs per pack (e.g. 'Koala Garbage Bags, black, 55 × 70 cm, 25 pcs'); keep brand names, drop the trailing " +
            "article number. The catalog name wins when it exists. In the answer, one line on what is still missing (barcodes, " +
            "weights, prices: counts from the result). Put the returned link into the answer as a Markdown link on its own line.",
        parameters: {
            type: "object",
            properties: {
                lines: {
                    type: "array",
                    items: {
                        type: "object",
                        properties: { code: { type: "string" }, qty: { type: "number" }, name_en: { anyOf: [{ type: "string" }, { type: "null" }], description: "English item name for the supplier" } },
                        required: ["code", "qty", "name_en"],
                        additionalProperties: false,
                    },
                },
                supplier: { anyOf: [{ type: "string" }, { type: "null" }], description: "supplier name if the reader gave one; null = from the settings" },
                order_no: { anyOf: [{ type: "string" }, { type: "null" }], description: "order number if the reader gave one; null = GP-KOALA-<date>" },
                notes: { anyOf: [{ type: "string" }, { type: "null" }], description: "short English notes for the supplier (delivery, packing); null for none" },
            },
            required: ["lines", "supplier", "order_no", "notes"],
            additionalProperties: false,
        },
        run: (ctx, args) => supplierOrder(ctx, args),
    };
}
