import "server-only";

import type { IsoDate } from "@/server/core/dates";
import type { DocumentKind, DocumentLineRecord, DocumentRecord, DocumentVersion } from "../protocol";

import type { ODataClient } from "./client";
import { KEYS, need, type DocumentEntityMap, type Mapping } from "./mapping";
import { datetimeLiteral, dayEnd, dayStart, guidLiteral } from "./queries";
import { EMPTY_GUID, num, str, type ODataRow } from "./rows";

const BATCH = 20;

const quote = (v: string) => `'${v.replaceAll("'", "''")}'`;
const keyField = "Ref_Key";
const clean = (v: string) => (v === EMPTY_GUID ? "" : v);

function rateOf(r: ODataRow, rate: string | null | undefined, multiplicity: string | null | undefined): number {
    const k = rate ? Number(r[rate]) : NaN;
    const m = multiplicity ? Number(r[multiplicity]) : 1;
    return Number.isFinite(k) && k > 0 ? k / (Number.isFinite(m) && m > 0 ? m : 1) : 1;
}

function breakdownRate(r: ODataRow, e: DocumentEntityMap, m: Mapping, amount: number, somContracts: ReadonlySet<string>): number | null {
    const bf = need(m.documents, "documents", KEYS.documents).breakdown_fields;
    const raw = e.breakdown ? r[e.breakdown] : null;
    if (!bf || !Array.isArray(raw) || amount <= 0) return null;
    const som = (l: ODataRow) => (bf.contract && somContracts.has(str(l, bf.contract)) ? 1 : rateOf(l, bf.rate, bf.multiplicity));
    const acc = (raw as ODataRow[]).reduce((s, l) => s + num(l, bf.amount) * som(l), 0);
    return acc > 0 ? acc / amount : null;
}

async function somContracts(client: ODataClient, m: Mapping, base: string, ents: readonly DocumentEntityMap[]): Promise<Set<string>> {
    const bf = need(m.documents, "documents", KEYS.documents).breakdown_fields;
    if (!base || !bf?.contract_catalog || !bf.contract_currency || !ents.some((e) => e.breakdown)) return new Set();
    const rows = await client.getAll(bf.contract_catalog, { filter: `${bf.contract_currency} eq ${guidLiteral(base)}`, select: [keyField] });
    return new Set(rows.map((r) => str(r, keyField)));
}

async function baseCurrency(client: ODataClient, m: Mapping): Promise<string> {
    const b = need(m.documents, "documents", KEYS.documents).base_currency;
    if (!b) return "";
    const rows = await client.getAll(b.catalog, { filter: `Code eq ${quote(b.code)}`, select: [keyField] });
    return rows.length ? str(rows[0], keyField) : "";
}

function documentRate(r: ODataRow, e: DocumentEntityMap, m: Mapping, currencyKey: string, base: string, som: ReadonlySet<string>): number {
    const f = need(m.documents, "documents", KEYS.documents).fields;
    if (base && currencyKey === base) return 1;
    return breakdownRate(r, e, m, num(r, f.amount), som) ?? rateOf(r, f.rate, f.multiplicity);
}

function entities(m: Mapping, kind: DocumentKind): DocumentEntityMap[] {
    const d = need(m.documents, "documents", KEYS.documents);
    return d.kinds[kind] ?? [];
}

function dateFilter(m: Mapping, e: DocumentEntityMap, start: IsoDate, end: IsoDate): string {
    const f = need(m.documents, "documents", KEYS.documents).fields;
    const parts = [`${f.date} ge ${datetimeLiteral(dayStart(start))}`, `${f.date} le ${datetimeLiteral(dayEnd(end))}`];
    if (e.operation) parts.push(`${f.operation} eq ${quote(e.operation)}`);
    return parts.join(" and ");
}

export async function documentVersions(client: ODataClient, m: Mapping, kind: DocumentKind, start: IsoDate, end: IsoDate): Promise<DocumentVersion[]> {
    const f = need(m.documents, "documents", KEYS.documents).fields;
    const out: DocumentVersion[] = [];
    for (const e of entities(m, kind)) {
        for await (const r of client.iterRows(e.entity, { filter: dateFilter(m, e, start, end), select: [keyField, f.version], orderBy: keyField })) {
            out.push({ key: str(r, keyField), version: str(r, f.version), entity: e.entity });
        }
    }
    return out;
}

function lineRows(r: ODataRow, e: DocumentEntityMap, m: Mapping): DocumentLineRecord[] {
    if (!e.lines) return [];
    const lf = need(m.documents, "documents", KEYS.documents).line_fields;
    const raw = r[e.lines];
    if (!Array.isArray(raw)) return [];
    return (raw as ODataRow[]).map((l, i) => ({
        lineNo: Number(l.LineNumber ?? i + 1),
        productKey: clean(str(l, lf.product)),
        qty: num(l, lf.qty),
        amount: num(l, lf.amount),
    }));
}

export async function documents(client: ODataClient, m: Mapping, kind: DocumentKind, items: readonly DocumentVersion[]): Promise<DocumentRecord[]> {
    const f = need(m.documents, "documents", KEYS.documents).fields;
    const out: DocumentRecord[] = [];
    const base = items.length ? await baseCurrency(client, m) : "";
    const som = items.length ? await somContracts(client, m, base, entities(m, kind)) : new Set<string>();
    for (const e of entities(m, kind)) {
        const keys = items.filter((i) => i.entity === e.entity).map((i) => i.key);
        const employee = e.employee_field === undefined ? f.employee : e.employee_field;
        const currency = e.currency_field ?? f.currency;
        const select = [keyField, f.version, f.number, f.date, f.posted, f.deleted, f.partner, f.org, f.amount, currency, ...(f.rate ? [f.rate] : []), ...(f.multiplicity ? [f.multiplicity] : []), ...(employee ? [employee] : []), ...(e.lines ? [e.lines] : []), ...(e.breakdown ? [e.breakdown] : [])];
        for (let i = 0; i < keys.length; i += BATCH) {
            const filter = keys.slice(i, i + BATCH).map((k) => `${keyField} eq ${guidLiteral(k)}`).join(" or ");
            for (const r of await client.getAll(e.entity, { filter, select, orderBy: keyField })) {
                out.push({
                    key: str(r, keyField),
                    kind,
                    entity: e.entity,
                    number: str(r, f.number).trim(),
                    date: str(r, f.date).replace("T", " ").slice(0, 19),
                    orgKey: clean(str(r, f.org)),
                    partnerKey: clean(str(r, f.partner)),
                    employeeKey: employee ? clean(str(r, employee)) : "",
                    amount: num(r, f.amount),
                    currencyKey: clean(str(r, currency)),
                    rate: documentRate(r, e, m, clean(str(r, currency)), base, som),
                    posted: r[f.posted] === true,
                    deleted: r[f.deleted] === true,
                    version: str(r, f.version),
                    lines: lineRows(r, e, m),
                });
            }
        }
    }
    return out;
}
