import "server-only";

import type { IsoDate } from "@/server/core/dates";
import { MappingError } from "@/server/core/errors";

import {
    aggregate,
    refRecord,
    type CashFlowRecord,
    type CashRecord,
    type DebtRecord,
    type DocumentKind,
    type DocumentRecord,
    type DocumentVersion,
    type OrgSalesRecord,
    type PnlRecord,
    type ProductRecord,
    type QtyRecord,
    type RefRecord,
    type SalesFactRecord,
    type Source,
} from "../protocol";
import { folderPath, splitCategory, type Folders } from "./categories";
import type { ODataClient } from "./client";
import { documents, documentVersions } from "./documents";
import { cash, cashFlow, debts, incomeExpenses, purchases, type FinanceCache } from "./finance";
import { KEYS, need, type CatalogMap, type Mapping } from "./mapping";
import * as queries from "./queries";
import { EMPTY_GUID, fieldList, keyOf, num, qtyRows, str, type ODataRow } from "./rows";

function managerOf(r: ODataRow, field: string): string {
    const v = str(r, field, "");
    return v === EMPTY_GUID ? "" : v;
}

export class ODataSource implements Source {
    readonly name = "odata";
    readonly cache: FinanceCache = {};

    constructor(
        readonly client: ODataClient,
        readonly m: Mapping,
    ) {}

    catalog(c: CatalogMap, filter: string | null | undefined, fields: string[]): Promise<ODataRow[]> {
        return this.client.getAll(c.entity, { filter: filter || null, select: fields, orderBy: c.key_field });
    }

    private async groupNames(p: CatalogMap): Promise<Map<string, string>> {
        const c = p.group_entity ? { ...p, entity: p.group_entity, key_field: "Ref_Key", name_field: "Description" } : p;
        const rows = await this.catalog(c, c.group_filter, [c.key_field, c.name_field]);
        return new Map(rows.map((r) => [keyOf(r, c.key_field), str(r, c.name_field).trim()]));
    }

    async products(): Promise<ProductRecord[]> {
        const p = need(this.m.products, "products", KEYS.products);
        const split = p.category_split || {};
        const hasSplit = Object.keys(split).length > 0;
        const fields = [p.key_field, p.code_field!, p.name_field];
        for (const f of [p.unit_field, p.group_field]) if (f) fields.push(f);
        if (hasSplit) fields.push("Parent_Key");
        const rows = await this.catalog(p, p.filter, fields);
        const groups = p.group_field ? await this.groupNames(p) : new Map<string, string>();
        const folders: Folders = new Map();
        if (hasSplit) {
            for (const r of await this.catalog(p, "IsFolder eq true", [p.key_field, p.name_field, "Parent_Key"])) {
                folders.set(keyOf(r, p.key_field), [str(r, p.name_field).trim(), str(r, "Parent_Key")]);
            }
        }
        return rows.map((r) => ({
            key: keyOf(r, p.key_field),
            code: str(r, p.code_field).trim(),
            name: str(r, p.name_field).trim(),
            unit: p.unit_field ? str(r, p.unit_field) : "",
            group: splitCategory(
                p.group_field ? (groups.get(str(r, p.group_field)) ?? "") : "",
                folderPath(str(r, "Parent_Key"), folders),
                split,
            ),
        }));
    }

    orgKeys(): string[] {
        return (this.m.organizations?.keys ?? []).map(String);
    }

    condition(orgField: string | null | undefined, extra?: Record<string, string[]> | null): string | null {
        const filters: Record<string, string[]> = { ...(extra ?? {}) };
        if (orgField) filters[orgField] = this.orgKeys();
        return queries.keysCondition(filters);
    }

    async consumption(start: IsoDate, end: IsoDate): Promise<QtyRecord[]> {
        const c = need(this.m.consumption, "consumption", KEYS.qty);
        const cond = this.condition(c.org_field);
        const path = queries.turnoversPath(c.register, c.virtual_table || "Turnovers", start, end, c.extra_params, cond);
        const rows = await this.client.getAll(path);
        return aggregate(qtyRows(rows, c.product_field, c.qty_field, c.amount_field, c.cost_field, c.org_field));
    }

    async stock(asOf: IsoDate | null): Promise<QtyRecord[]> {
        const s = need(this.m.stock, "stock", KEYS.qty);
        const whField = s.warehouse_field;
        const whKeys = s.warehouse_keys ?? [];
        if (whKeys.length && !whField) {
            throw new MappingError("odata_mapping.yaml: stock.warehouse_keys berilgan, lekin stock.warehouse_field yo'q");
        }
        const cond = this.condition(s.org_field, whKeys.length ? { [whField!]: whKeys.map(String) } : null);
        const path = queries.balancePath(s.register, s.virtual_table || "Balance", asOf, s.extra_params, cond);
        const rows = await this.client.getAll(path);
        return aggregate(qtyRows(rows, s.product_field, s.qty_field, null, s.cost_field, s.org_field));
    }

    private async refs(kind: string): Promise<RefRecord[]> {
        const c = this.m.catalogs?.[kind];
        if (!c) return [];
        need(c, `catalogs.${kind}`, KEYS.catalog);
        const fields = [c.key_field, c.name_field];
        for (const f of [c.code_field, c.group_field, c.manager_field]) if (f) fields.push(f);
        const rows = await this.catalog(c, c.filter, fields);
        const groups = c.group_field ? await this.groupNames(c) : new Map<string, string>();
        return rows.map((r) =>
            refRecord(
                keyOf(r, c.key_field),
                str(r, c.name_field).trim(),
                c.code_field ? str(r, c.code_field).trim() : "",
                c.group_field ? (groups.get(str(r, c.group_field)) ?? "") : "",
                c.manager_field ? managerOf(r, c.manager_field) : "",
            ),
        );
    }

    customers(): Promise<RefRecord[]> {
        return this.refs("customers");
    }

    employees(): Promise<RefRecord[]> {
        return this.refs("employees");
    }

    departments(): Promise<RefRecord[]> {
        return this.refs("departments");
    }

    async organizations(): Promise<RefRecord[]> {
        const keys = new Set(this.orgKeys());
        return (await this.refs("organizations")).filter((r) => !keys.size || keys.has(r.key));
    }

    async salesFacts(start: IsoDate, end: IsoDate): Promise<SalesFactRecord[]> {
        const sf = need(this.m.sales_facts, "sales_facts", KEYS.salesFacts);
        const d = sf.dimensions;
        const org = d.organization;
        const path = queries.turnoversPath(sf.register, sf.virtual_table || "Turnovers", start, end, sf.extra_params, this.condition(org));
        const totals = new Map<string, { k: string[]; t: [number, number, number] }>();
        for (const r of await this.client.getAll(path)) {
            for (const f of [sf.qty_field, sf.amount_field, sf.cost_field]) {
                if (!(f in r)) throw new MappingError(`'${f}' maydoni 1C javobida yo'q. Mavjud: ${fieldList(r)}. odata_mapping.yaml: sales_facts`);
            }
            const product = str(r, d.product);
            if (!product || product === EMPTY_GUID) continue;
            const k = [product, str(r, d.customer, EMPTY_GUID), str(r, d.employee, EMPTY_GUID), str(r, d.department, EMPTY_GUID), org ? str(r, org, EMPTY_GUID) : ""];
            const id = k.join("\u0000");
            const e = totals.get(id) ?? { k, t: [0, 0, 0] };
            e.t[0] += num(r, sf.qty_field);
            e.t[1] += num(r, sf.amount_field);
            e.t[2] += num(r, sf.cost_field);
            totals.set(id, e);
        }
        return [...totals.values()].map(({ k, t }) => ({
            productKey: k[0],
            customerKey: k[1],
            employeeKey: k[2],
            departmentKey: k[3],
            qty: t[0],
            amount: t[1],
            cost: t[2],
            orgKey: k[4],
        }));
    }

    async salesByOrg(start: IsoDate, end: IsoDate): Promise<OrgSalesRecord[]> {
        const c = need(this.m.daily_sales, "daily_sales", KEYS.dailySales);
        const path = queries.turnoversPath(c.register, "Turnovers", start, end, c.extra_params, this.condition(c.org_field));
        const pf = c.product_field;
        const totals = new Map<string, OrgSalesRecord>();
        for (const r of await this.client.getAll(path)) {
            const org = str(r, c.org_field, EMPTY_GUID);
            const prod = pf ? str(r, pf, EMPTY_GUID) : "";
            const id = `${org}\u0000${prod}`;
            const t = totals.get(id) ?? { orgKey: org, amount: 0, cost: 0, productKey: prod };
            t.amount += num(r, c.amount_field);
            t.cost += num(r, c.cost_field);
            totals.set(id, t);
        }
        return [...totals.values()];
    }

    cash(asOf: IsoDate): Promise<CashRecord[]> {
        return cash(this, asOf);
    }

    receivables(asOf: IsoDate, days: number[]): Promise<DebtRecord[]> {
        return debts(this, need(this.m.finance?.receivables, "finance.receivables", KEYS.debt), asOf, days);
    }

    payables(asOf: IsoDate, days: number[]): Promise<DebtRecord[]> {
        return debts(this, need(this.m.finance?.payables, "finance.payables", KEYS.debt), asOf, days);
    }

    purchases(start: IsoDate, end: IsoDate): Promise<QtyRecord[]> {
        return purchases(this, start, end);
    }

    cashFlow(start: IsoDate, end: IsoDate): Promise<CashFlowRecord[]> {
        return cashFlow(this, start, end);
    }

    incomeExpenses(start: IsoDate, end: IsoDate): Promise<PnlRecord[]> {
        return incomeExpenses(this, start, end);
    }

    documentVersions(kind: DocumentKind, start: IsoDate, end: IsoDate): Promise<DocumentVersion[]> {
        return documentVersions(this.client, this.m, kind, start, end);
    }

    documents(kind: DocumentKind, items: readonly DocumentVersion[]): Promise<DocumentRecord[]> {
        return documents(this.client, this.m, kind, items);
    }
}
