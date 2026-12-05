import "server-only";

import { monthEnd, type IsoDate } from "@/server/core/dates";
import { pySum } from "@/server/core/round";

import type { DocumentKind, DocumentRecord, DocumentVersion, SalesFactRecord } from "../protocol";

type Facts = (start: IsoDate, end: IsoDate) => Promise<SalesFactRecord[]>;

async function saleDocuments(facts: Facts, start: IsoDate, end: IsoDate): Promise<DocumentRecord[]> {
    const groups = new Map<string, SalesFactRecord[]>();
    for (const f of await facts(start, end)) {
        const id = [f.customerKey, f.orgKey, f.employeeKey].join("|");
        groups.set(id, [...(groups.get(id) ?? []), f]);
    }
    return [...groups.values()].map((rows, i) => ({
        key: `demo-sale-${start.slice(0, 7)}-${String(i + 1).padStart(4, "0")}`,
        kind: "sale",
        entity: "demo",
        number: `D-${start.slice(2, 4)}${start.slice(5, 7)}-${i + 1}`,
        date: `${end} 12:00:00`,
        orgKey: rows[0].orgKey,
        partnerKey: rows[0].customerKey,
        employeeKey: rows[0].employeeKey,
        amount: pySum(rows.map((f) => f.amount)),
        currencyKey: "",
        rate: 1,
        posted: true,
        deleted: false,
        version: "1",
        lines: rows.map((f, n) => ({ lineNo: n + 1, productKey: f.productKey, qty: f.qty, amount: f.amount })),
    }));
}

export async function demoDocumentVersions(facts: Facts, kind: DocumentKind, start: IsoDate, end: IsoDate): Promise<DocumentVersion[]> {
    if (kind !== "sale") return [];
    return (await saleDocuments(facts, start, end)).map((d) => ({ key: d.key, version: d.version, entity: d.entity }));
}

export async function demoDocuments(facts: Facts, kind: DocumentKind, items: readonly DocumentVersion[]): Promise<DocumentRecord[]> {
    if (kind !== "sale" || !items.length) return [];
    const want = new Set(items.map((i) => i.key));
    const out: DocumentRecord[] = [];
    for (const m of new Set(items.map((i) => i.key.slice(10, 17)))) {
        out.push(...(await saleDocuments(facts, `${m}-01`, monthEnd(`${m}-01`))).filter((d) => want.has(d.key)));
    }
    return out;
}
