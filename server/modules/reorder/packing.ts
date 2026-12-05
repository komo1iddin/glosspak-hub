import "server-only";

import { loadModuleConfig } from "@/server/core/settings";

import type { CatalogItem } from "./supplierOrder";

export { loadCatalog } from "./supplierOrder";

export type Packing = {
    totalKg: number | null;
    missingWeight: number;
    truckKg: number | null;
    trucks: number | null;
    lastFill: number | null;
};

export function packOrder(lines: readonly { code: string; qty: number }[], catalog: ReadonlyMap<string, CatalogItem>, truckKg: number | null): Packing {
    let kg = 0;
    let missing = 0;
    for (const l of lines) {
        if (!(l.qty > 0)) continue;
        const w = catalog.get(l.code)?.kgPerPack ?? null;
        if (w === null) missing++;
        else kg += w * l.qty;
    }
    const totalKg = missing ? null : Math.round(kg);
    if (totalKg === null || !truckKg || truckKg <= 0) return { totalKg, missingWeight: missing, truckKg: truckKg ?? null, trucks: null, lastFill: null };
    const trucks = Math.max(1, Math.ceil(totalKg / truckKg));
    const rest = totalKg - (trucks - 1) * truckKg;
    return { totalKg, missingWeight: 0, truckKg, trucks, lastFill: Math.round((rest / truckKg) * 100) / 100 };
}

const REQUEST =
    "Dear partner, shipment No. {id} ({qty} packs) was expected at our warehouse on {eta} and is {days} days late. Please confirm its current status and the new arrival date. Thank you, LLC “Glosspak”.";

export function supplierRequest(sh: { id: number; qty: number; eta: string; days: number }): string {
    const raw = (loadModuleConfig("reorder").supplier_order ?? {}) as Record<string, unknown>;
    const template = typeof raw.request_template === "string" && raw.request_template.trim() ? raw.request_template : REQUEST;
    const date = `${sh.eta.slice(8, 10)}.${sh.eta.slice(5, 7)}.${sh.eta.slice(0, 4)}`;
    const values: Record<string, string> = { id: String(sh.id), qty: new Intl.NumberFormat("en-US").format(Math.round(sh.qty)), eta: date, days: String(sh.days) };
    return template.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);
}
