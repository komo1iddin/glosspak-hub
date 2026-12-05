import { pyRound, pySum } from "@/server/core/round";

export interface Line {
    kod: string;
    nomi: string;
    kategoriya: string;
    oneOff: boolean;
    mijozKey: string;
    mijoz: string;
    xodimKey: string;
    xodim: string;
    qty: number;
    summa: number;
    foyda: number;
}

const r2 = (v: number) => pyRound(v, 2);

function pct(a: number, b: number): number | null {
    return b ? pyRound(((a - b) / Math.abs(b)) * 100, 1) : null;
}

function sum(lines: readonly Line[], f: "summa" | "qty" | "foyda" = "summa"): number {
    return pySum(lines.map((x) => x[f]));
}

function by(lines: readonly Line[], key: "kod" | "mijozKey" | "xodimKey"): Map<string, Line[]> {
    const out = new Map<string, Line[]>();
    for (const x of lines) {
        const g = out.get(x[key]);
        if (g) g.push(x);
        else out.set(x[key], [x]);
    }
    return out;
}

function union<K>(a: Map<K, unknown>, b: Map<K, unknown>): K[] {
    const keys = [...a.keys()];
    for (const k of b.keys()) if (!a.has(k)) keys.push(k);
    return keys;
}

function byAbsChangeDesc<T extends { change: number }>(rows: T[]): T[] {
    return rows.sort((x, y) => Math.abs(y.change) - Math.abs(x.change));
}

export interface CustomerChangeRow {
    mijozKey: string;
    mijoz: string;
    a: number;
    b: number;
    change: number;
}
export type CustomerGroup = "lost" | "new" | "grown" | "declined" | "other";
export interface CustomerGroupSummary {
    customers: number;
    change: number;
    top: CustomerChangeRow[];
}

function customers(a: readonly Line[], b: readonly Line[], top: number): Record<CustomerGroup, CustomerGroupSummary> {
    const sa = by(a, "mijozKey");
    const sb = by(b, "mijozKey");
    const names = new Map<string, string>();
    for (const x of [...a, ...b]) names.set(x.mijozKey, x.mijoz);
    const groups: Record<CustomerGroup, CustomerChangeRow[]> = { lost: [], new: [], grown: [], declined: [], other: [] };
    for (const key of union(sa, sb)) {
        const va = sum(sa.get(key) ?? []);
        const vb = sum(sb.get(key) ?? []);
        const row = { mijozKey: key, mijoz: names.get(key)!, a: r2(va), b: r2(vb), change: r2(va - vb) };
        if (vb > 0 && va <= 0) groups.lost.push(row);
        else if (va > 0 && vb <= 0) groups.new.push(row);
        else if (va > 0 && vb > 0) groups[va >= vb ? "grown" : "declined"].push(row);
        else groups.other.push(row);
    }
    const out = {} as Record<CustomerGroup, CustomerGroupSummary>;
    for (const g of Object.keys(groups) as CustomerGroup[]) {
        const rows = byAbsChangeDesc(groups[g]);
        out[g] = { customers: rows.length, change: r2(pySum(rows.map((r) => r.change))), top: rows.slice(0, top) };
    }
    return out;
}

export interface CategoryChangeRow {
    kategoriya: string;
    a: number;
    b: number;
    volume: number;
    price: number;
    appeared: number;
    disappeared: number;
    change: number;
    pct: number | null;
}

function categories(a: readonly Line[], b: readonly Line[]): CategoryChangeRow[] {
    const pa = by(a, "kod");
    const pb = by(b, "kod");
    type Acc = { a: number; b: number; volume: number; price: number; appeared: number; disappeared: number };
    const cats = new Map<string, Acc>();
    for (const kod of union(pa, pb)) {
        const la = pa.get(kod) ?? [];
        const lb = pb.get(kod) ?? [];
        const cat = (la.length ? la : lb)[0].kategoriya;
        const qa = sum(la, "qty");
        const qb = sum(lb, "qty");
        const va = sum(la);
        const vb = sum(lb);
        let c = cats.get(cat);
        if (!c) {
            c = { a: 0, b: 0, volume: 0, price: 0, appeared: 0, disappeared: 0 };
            cats.set(cat, c);
        }
        c.a += va;
        c.b += vb;
        if (qa && qb) {
            const priceA = va / qa;
            const priceB = vb / qb;
            c.volume += (qa - qb) * priceB;
            c.price += (priceA - priceB) * qa;
        } else if (va && !vb) {
            c.appeared += va;
        } else if (vb && !va) {
            c.disappeared -= vb;
        } else {
            c.volume += va - vb;
        }
    }
    const rows = [...cats].map(([k, c]) => ({
        kategoriya: k,
        a: r2(c.a),
        b: r2(c.b),
        volume: r2(c.volume),
        price: r2(c.price),
        appeared: r2(c.appeared),
        disappeared: r2(c.disappeared),
        change: r2(c.a - c.b),
        pct: pct(c.a, c.b),
    }));
    return byAbsChangeDesc(rows);
}

export interface EmployeeChangeRow {
    xodimKey: string;
    xodim: string;
    a: number;
    b: number;
    change: number;
}

function employees(a: readonly Line[], b: readonly Line[], top: number): EmployeeChangeRow[] {
    const ea = by(a, "xodimKey");
    const eb = by(b, "xodimKey");
    const names = new Map<string, string>();
    for (const x of [...a, ...b]) names.set(x.xodimKey, x.xodim);
    const rows = union(ea, eb).map((k) => {
        const ra = r2(sum(ea.get(k) ?? []));
        const rb = r2(sum(eb.get(k) ?? []));
        return { xodimKey: k, xodim: names.get(k)!, a: ra, b: rb, change: r2(ra - rb) };
    });
    return byAbsChangeDesc(rows).slice(0, top);
}

export interface OneOffSale {
    mijoz: string;
    mijozKey: string;
    kod: string;
    nomi: string;
    summa: number;
}

function oneOffSales(lines: readonly Line[], top: number): OneOffSale[] {
    const rows = lines
        .filter((x) => x.summa)
        .map((x) => ({ mijoz: x.mijoz, mijozKey: x.mijozKey, kod: x.kod, nomi: x.nomi, summa: r2(x.summa) }));
    return rows.sort((x, y) => Math.abs(y.summa) - Math.abs(x.summa)).slice(0, top);
}

export interface ChangeBreakdown {
    total: {
        a: number;
        b: number;
        change: number;
        pct: number | null;
        profitA: number;
        profitB: number;
        marginA: number | null;
        marginB: number | null;
        customersA: number;
        customersB: number;
    };
    oneOff: { a: number; b: number; change: number; salesA: OneOffSale[]; salesB: OneOffSale[] };
    recurring: { a: number; b: number; change: number; pct: number | null };
    recurringByCustomer: Record<CustomerGroup, CustomerGroupSummary>;
    recurringByCategory: CategoryChangeRow[];
    recurringByEmployee: EmployeeChangeRow[];
}

export function breakdown(a: readonly Line[], b: readonly Line[], top = 10): ChangeBreakdown {
    const ra = a.filter((x) => !x.oneOff);
    const rb = b.filter((x) => !x.oneOff);
    const oa = a.filter((x) => x.oneOff);
    const ob = b.filter((x) => x.oneOff);
    const ta = sum(a);
    const tb = sum(b);
    const fa = sum(a, "foyda");
    const fb = sum(b, "foyda");
    const buyers = (ls: readonly Line[]) => new Set(ls.filter((x) => x.summa > 0).map((x) => x.mijozKey)).size;
    return {
        total: {
            a: r2(ta),
            b: r2(tb),
            change: r2(ta - tb),
            pct: pct(ta, tb),
            profitA: r2(fa),
            profitB: r2(fb),
            marginA: ta ? pyRound((fa / ta) * 100, 1) : null,
            marginB: tb ? pyRound((fb / tb) * 100, 1) : null,
            customersA: buyers(a),
            customersB: buyers(b),
        },
        oneOff: {
            a: r2(sum(oa)),
            b: r2(sum(ob)),
            change: r2(sum(oa) - sum(ob)),
            salesA: oneOffSales(oa, top),
            salesB: oneOffSales(ob, top),
        },
        recurring: { a: r2(sum(ra)), b: r2(sum(rb)), change: r2(sum(ra) - sum(rb)), pct: pct(sum(ra), sum(rb)) },
        recurringByCustomer: customers(ra, rb, top),
        recurringByCategory: categories(ra, rb),
        recurringByEmployee: employees(ra, rb, top),
    };
}
