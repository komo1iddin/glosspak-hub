export const OTHERS = "__others__";

export interface CategoryMonthInput {
    oy: string;
    kategoriya: string;
    sales: number | null;
    profit: number | null;
}

export interface CategoryMonthRow {
    oy: string;
    kategoriya: string;
    sales: number;
    profit: number;
}

export function categoryMonthly(rows: readonly CategoryMonthInput[], topN: number): [CategoryMonthRow[], string[]] {
    const totals = new Map<string, number>();
    for (const r of rows) totals.set(r.kategoriya, (totals.get(r.kategoriya) ?? 0) + (r.sales || 0));
    const order = [...totals.keys()].sort((a, b) => totals.get(b)! - totals.get(a)!);
    const keep = new Set(order.length > topN + 1 ? order.slice(0, topN) : order);
    const out = new Map<string, CategoryMonthRow>();
    for (const r of rows) {
        const name = keep.has(r.kategoriya) ? r.kategoriya : OTHERS;
        const oy = String(r.oy).slice(0, 10);
        const key = `${oy}\u0000${name}`;
        let acc = out.get(key);
        if (!acc) {
            acc = { oy, kategoriya: name, sales: 0, profit: 0 };
            out.set(key, acc);
        }
        acc.sales += r.sales || 0;
        acc.profit += r.profit || 0;
    }
    const series = [...order.filter((c) => keep.has(c)), ...(keep.size < order.length ? [OTHERS] : [])];
    const sorted = [...out.values()].sort((a, b) => (a.oy < b.oy ? -1 : a.oy > b.oy ? 1 : 0));
    return [sorted, series];
}
