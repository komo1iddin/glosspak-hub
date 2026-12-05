import "server-only";

import { MappingError } from "@/server/core/errors";

import { qtyRecord, type QtyRecord } from "../protocol";

export type ODataRow = Record<string, unknown>;

export const EMPTY_GUID = "00000000-0000-0000-0000-000000000000";

export function str(r: ODataRow, field: string | null | undefined, fallback = ""): string {
    if (!field) return fallback;
    const v = r[field];
    return v ? String(v) : fallback;
}

export function field(r: ODataRow, name: string): unknown {
    if (!(name in r)) throw new MappingError(`'${name}' maydoni 1C javobida yo'q. Mavjud: ${fieldList(r)}. config/odata_mapping.yaml'ni tekshiring`);
    return r[name];
}

export function keyOf(r: ODataRow, name: string): string {
    return String(field(r, name));
}

export function num(r: ODataRow, name: string): number {
    const v = field(r, name);
    if (!v) return 0;
    const n = Number(v);
    if (Number.isNaN(n)) throw new MappingError(`'${name}' maydoni son emas: ${JSON.stringify(v)}`);
    return n;
}

export function fieldList(r: ODataRow): string {
    return "[" + Object.keys(r).sort().map((k) => `'${k}'`).join(", ") + "]";
}

export function qtyRows(
    rows: ODataRow[],
    keyField: string,
    qtyField: string,
    amountField?: string | null,
    costField?: string | null,
    orgField?: string | null,
): QtyRecord[] {
    const out: QtyRecord[] = [];
    for (const r of rows) {
        const key = r[keyField];
        if (!key || key === EMPTY_GUID) continue;
        for (const f of [qtyField, amountField, costField]) {
            if (f && !(f in r)) {
                throw new MappingError(
                    `'${f}' maydoni 1C javobida yo'q. Mavjud maydonlar: ${fieldList(r)}. ` +
                        "config/odata_mapping.yaml'ni tekshiring (hub sample ...).",
                );
            }
        }
        out.push(
            qtyRecord(
                String(key),
                num(r, qtyField),
                amountField ? num(r, amountField) : 0,
                costField ? num(r, costField) : 0,
                orgField ? str(r, orgField, EMPTY_GUID) : "",
            ),
        );
    }
    return out;
}
