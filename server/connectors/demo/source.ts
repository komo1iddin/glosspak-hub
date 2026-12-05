import "server-only";

import { addDays, isoWeekday, monthEnd, monthStart, type IsoDate } from "@/server/core/dates";
import { pyRound, pySum } from "@/server/core/round";

import {
    qtyRecord,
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
import { demoDocuments, demoDocumentVersions } from "./documents";
import { PyRandom } from "./pyrandom";

const CATALOG: [string, string, number, number][] = [
    ["KO-5570", "Koala chiqindi paketi 55x70, rulon 20 dona", 4200, 0.6],
    ["KO-4550", "Koala chiqindi paketi 45x50, rulon 20 dona", 3100, 2.25],
    ["KO-6090", "Koala chiqindi paketi 60x90, rulon 10 dona", 2600, 3.0],
    ["KO-90130", "Koala chiqindi paketi 90x130, rulon 10 dona", 900, 3.5],
    ["KO-80110", "Koala chiqindi paketi 80x110, rulon 10 dona", 1100, 1.9],
    ["ST-500-17", "Stretch plyonka 500 mm 17 mkm", 7800, 0.9],
    ["ST-500-20", "Stretch plyonka 500 mm 20 mkm", 5200, 2.45],
    ["ST-500-23", "Stretch plyonka 500 mm 23 mkm", 2400, 2.8],
    ["ST-250-17", "Stretch plyonka 250 mm 17 mkm (qo'l)", 1600, 4.2],
    ["PK-FAS-30", "Fasovka paket 30x40", 0, 2.0],
];

export function demoKey(i: number): string {
    return `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`;
}

export const GLOSSPAK = demoKey(400);
export const MULTIPAK = demoKey(401);
const MULTIPAK_SHARE = 0.4;

function multipak(code: string): boolean {
    return code.startsWith("ST");
}

const yearMonth = (d: IsoDate) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7));
const productIndex = (key: string) => Number(key.slice(-12)) - 1;

const CUSTOMERS: [string, string][] = [
    ["Do'kon District 1", "Chakana"],
    ["Market B", "Supermarket"],
    ["Market A", "Supermarket"],
    ["Bozor Ali", "Bozor"],
    ["Eski mijoz", "Bozor"],
    ["Yangi mijoz", "Chakana"],
];

const EXPENSES: [string, number][] = [
    ["Xodimlar oyliklari", 0.045],
    ["Ijara", 0.012],
    ["Transport", 0.01],
    ["Marketing", 0.004],
];

export class DemoSource implements Source {
    readonly name = "demo";

    constructor(readonly seed = 42) {}

    async products(): Promise<ProductRecord[]> {
        const groups: Record<string, string> = { KO: "Koala", ST: "Stretch", PK: "Paket" };
        return CATALOG.map(([code, name], i) => ({ key: demoKey(i + 1), code, name, unit: "dona", group: groups[code.slice(0, 2)] }));
    }

    private consumptionSync(start: IsoDate): QtyRecord[] {
        const rnd = new PyRandom(`${this.seed}-${start}`);
        const out: QtyRecord[] = [];
        CATALOG.forEach(([, , base], i) => {
            if (base === 0) return;
            const qty = pyRound(base * rnd.uniform(0.75, 1.3));
            const price = 5000 + 1000 * i;
            const amount = qty * price;
            out.push(qtyRecord(demoKey(i + 1), qty, amount, pyRound(amount * rnd.uniform(0.7, 0.9)), GLOSSPAK));
        });
        for (const r of [...out]) {
            const code = CATALOG[productIndex(r.productKey)][0];
            if (multipak(code)) {
                const q = pyRound(r.qty * MULTIPAK_SHARE);
                out.push(qtyRecord(r.productKey, q, (r.amount * q) / r.qty, (r.cost * q) / r.qty, MULTIPAK));
            }
        }
        return out;
    }

    async consumption(start: IsoDate, end: IsoDate): Promise<QtyRecord[]> {
        void end;
        return this.consumptionSync(start);
    }

    async customers(): Promise<RefRecord[]> {
        return CUSTOMERS.map(([n, g], i) => refRecord(demoKey(100 + i), n, `C${i + 1}`, g));
    }

    async employees(): Promise<RefRecord[]> {
        return ["Anvar", "Temur", "Sardor"].map((n, i) => refRecord(demoKey(200 + i), n));
    }

    async departments(): Promise<RefRecord[]> {
        return [refRecord(demoKey(300), "MULTIPAK"), refRecord(demoKey(301), "KOALA")];
    }

    async organizations(): Promise<RefRecord[]> {
        return [refRecord(GLOSSPAK, "GLOSSPAK"), refRecord(MULTIPAK, "MULTIPAK")];
    }

    async salesFacts(start: IsoDate, end: IsoDate): Promise<SalesFactRecord[]> {
        void end;
        const rnd = new PyRandom(`${this.seed}-sf-${start}`);
        const monthIdx = yearMonth(start);
        const out: SalesFactRecord[] = [];
        const fact = (p: number, c: number, e: number, d: number, qty: number, amount: number, cost: number, org: string): SalesFactRecord => ({
            productKey: demoKey(p),
            customerKey: demoKey(c),
            employeeKey: demoKey(e),
            departmentKey: demoKey(d),
            qty,
            amount,
            cost,
            orgKey: org,
        });
        CATALOG.forEach(([code, , base], i) => {
            if (base === 0) return;
            const price = 5000 + 1000 * i;
            for (let c = 0; c < 6; c++) {
                if (c === 4 && monthIdx >= 2026 * 12 + 8) continue;
                if (c === 5 && monthIdx < 2026 * 12 + 10) continue;
                const qty = pyRound((base / 6) * rnd.uniform(0.5, 1.5));
                if (!qty) continue;
                const amount = qty * price;
                out.push(fact(i + 1, 100 + c, 200 + (c % 3), code.startsWith("ST") ? 300 : 301, qty, amount, pyRound(amount * rnd.uniform(0.7, 0.9)), GLOSSPAK));
                if (multipak(code) && c === 1) {
                    const q = pyRound(qty * MULTIPAK_SHARE * 6);
                    out.push(fact(i + 1, 101, 201, 300, q, q * price, pyRound(q * price * 0.8), MULTIPAK));
                }
            }
        });
        return out;
    }

    async salesByOrg(start: IsoDate, end: IsoDate): Promise<OrgSalesRecord[]> {
        const out = new Map<string, { org: string; prod: string; t: [number, number] }>();
        for (let d = start; d <= end; d = addDays(d, 1)) {
            if (isoWeekday(d) === 7) continue;
            const first = monthStart(d);
            const last = monthEnd(d);
            let n = 0;
            for (let x = first; x <= last; x = addDays(x, 1)) if (isoWeekday(x) !== 7) n++;
            for (const r of this.consumptionSync(first)) {
                const k = `${r.orgKey}\u0000${r.productKey}`;
                const e = out.get(k) ?? { org: r.orgKey, prod: r.productKey, t: [0, 0] };
                e.t[0] += r.amount / n;
                e.t[1] += r.cost / n;
                out.set(k, e);
            }
        }
        return [...out.values()].map((e) => ({ orgKey: e.org, amount: e.t[0], cost: e.t[1], productKey: e.prod }));
    }

    async cash(asOf: IsoDate): Promise<CashRecord[]> {
        void asOf;
        return [
            { orgKey: GLOSSPAK, accountKey: demoKey(500), account: "Asosiy kassa", kind: "naqd", currency: "UZS", amount: 42_000_000, amountCur: 42_000_000 },
            { orgKey: GLOSSPAK, accountKey: demoKey(501), account: "Hisob raqam (UZS)", kind: "bank", currency: "UZS", amount: 310_000_000, amountCur: 310_000_000 },
            { orgKey: GLOSSPAK, accountKey: demoKey(502), account: "Hisob raqam (USD)", kind: "bank", currency: "USD", amount: 126_000_000, amountCur: 10_000 },
            { orgKey: MULTIPAK, accountKey: demoKey(503), account: "MULTIPAK hisob raqam", kind: "bank", currency: "UZS", amount: 55_000_000, amountCur: 55_000_000 },
        ];
    }

    async receivables(asOf: IsoDate, days: number[]): Promise<DebtRecord[]> {
        void asOf;
        const rows: [number, number, number, number[]][] = [
            [0, 18_000_000, 0, [1.0, 1.0, 1.0]],
            [1, 240_000_000, 0, [0.7, 0.9, 1.0]],
            [2, 95_000_000, 0, [0.4, 0.6, 0.8]],
            [3, 12_000_000, 0, [0.0, 0.5, 1.0]],
            [4, 30_000_000, 0, [0.0, 0.0, 0.0]],
            [5, 0, 5_000_000, [0.0, 0.0, 0.0]],
        ];
        const out: DebtRecord[] = rows.map(([c, debt, advance, share]) => ({
            orgKey: GLOSSPAK,
            customerKey: demoKey(100 + c),
            debt,
            advance,
            receipts: share.slice(0, days.length).map((s) => debt * s),
        }));
        return [...out, { orgKey: MULTIPAK, customerKey: demoKey(101), debt: 60_000_000, advance: 0, receipts: days.map(() => 60_000_000) }];
    }

    async payables(asOf: IsoDate, days: number[]): Promise<DebtRecord[]> {
        void asOf;
        const zeros = days.map(() => 0);
        return [
            { orgKey: GLOSSPAK, customerKey: demoKey(110), debt: 180_000_000, advance: 0, receipts: [0.5, 1.0, 1.0].slice(0, days.length).map((s) => 180_000_000 * s) },
            { orgKey: GLOSSPAK, customerKey: demoKey(111), debt: 40_000_000, advance: 0, receipts: zeros },
            { orgKey: GLOSSPAK, customerKey: demoKey(112), debt: 0, advance: 25_000_000, receipts: zeros },
        ];
    }

    async purchases(start: IsoDate, end: IsoDate): Promise<QtyRecord[]> {
        void end;
        const idx = yearMonth(start) - (2026 * 12 + 1);
        return this.consumptionSync(start).map((r) => {
            const i = productIndex(r.productKey);
            const price = (5000 + 1000 * i) * 0.8 * (1 + 0.01 * idx) * (i === 0 && idx >= 9 ? 1.2 : 1.0);
            return qtyRecord(r.productKey, r.qty, pyRound(r.qty * price), 0, r.orgKey);
        });
    }

    async cashFlow(start: IsoDate, end: IsoDate): Promise<CashFlowRecord[]> {
        void end;
        const out: CashFlowRecord[] = [];
        for (const org of [GLOSSPAK, MULTIPAK]) {
            const rows = this.consumptionSync(start).filter((r) => r.orgKey === org);
            const sales = pySum(rows.map((r) => r.amount));
            const cost = pySum(rows.map((r) => r.cost));
            out.push(
                { orgKey: org, itemKey: demoKey(700), item: "Mijozlardan to'lov", inflow: pyRound(sales * 0.95), outflow: 0 },
                { orgKey: org, itemKey: demoKey(701), item: "Yetkazib beruvchilarga to'lov", inflow: 0, outflow: pyRound(cost * 1.02) },
                { orgKey: org, itemKey: demoKey(702), item: "Ish haqi", inflow: 0, outflow: pyRound(sales * 0.045) },
            );
        }
        return out;
    }

    async incomeExpenses(start: IsoDate, end: IsoDate): Promise<PnlRecord[]> {
        void end;
        const out: PnlRecord[] = [];
        for (const org of [GLOSSPAK, MULTIPAK]) {
            const rows = this.consumptionSync(start).filter((r) => r.orgKey === org);
            const revenue = pySum(rows.map((r) => r.amount));
            const cost = pySum(rows.map((r) => r.cost));
            out.push(
                { orgKey: org, accountKey: demoKey(600), account: "Sotuv tushumi", kind: "revenue", amount: revenue },
                { orgKey: org, accountKey: demoKey(601), account: "Sotilgan tovar tannarxi", kind: "cost", amount: cost },
                ...EXPENSES.map(([name, share], i): PnlRecord => ({ orgKey: org, accountKey: demoKey(610 + i), account: name, kind: "expense", amount: pyRound(revenue * share) })),
            );
        }
        return [
            ...out,
            { orgKey: GLOSSPAK, accountKey: demoKey(620), account: "Boshqa daromad", kind: "other_income", amount: 1_500_000 },
            { orgKey: GLOSSPAK, accountKey: demoKey(621), account: "Bank xizmati", kind: "other_expense", amount: 600_000 },
        ];
    }

    async stock(asOf: IsoDate | null): Promise<QtyRecord[]> {
        void asOf;
        const rec = (i: number, qty: number, org: string) => qtyRecord(demoKey(i + 1), qty, 0, pyRound(qty * (4000 + 800 * i) + 0.37, 2), org);
        const out = CATALOG.map(([, , base, months], i) => rec(i, base ? pyRound(base * months) : 350, GLOSSPAK));
        CATALOG.forEach(([code, , base], i) => {
            if (multipak(code)) out.push(rec(i, pyRound(base * 0.5), MULTIPAK));
        });
        return out;
    }

    documentVersions(kind: DocumentKind, start: IsoDate, end: IsoDate): Promise<DocumentVersion[]> {
        return demoDocumentVersions((a, b) => this.salesFacts(a, b), kind, start, end);
    }

    documents(kind: DocumentKind, items: readonly DocumentVersion[]): Promise<DocumentRecord[]> {
        return demoDocuments((a, b) => this.salesFacts(a, b), kind, items);
    }
}
