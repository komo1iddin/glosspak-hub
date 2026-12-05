import { pyRound, pySum } from "@/server/core/round";

export interface ProductHistory {
    kod: string;
    nomi?: string;
    kategoriya?: string;
    sales?: Readonly<Record<string, number>>;
    profit?: Readonly<Record<string, number>>;
    stock?: Readonly<Record<string, number>>;
}

export interface LostSalesRow {
    kod: string;
    nomi: string;
    kategoriya: string;
    emptyMonths: string[];
    normalMonthSales: number;
    baseMonths: number;
    lostSales: number;
    lostProfit: number;
}

export function estimate(products: Iterable<ProductHistory>, period: readonly string[], baseMonths = 3): LostSalesRow[] {
    const out: LostSalesRow[] = [];
    for (const p of products) {
        const sales = p.sales ?? {};
        const profit = p.profit ?? {};
        const stock = p.stock ?? {};
        const stocked = Object.entries(stock)
            .filter(([, q]) => q > 0)
            .map(([m]) => m);
        if (stocked.length < baseMonths) continue;
        const baseSales = pySum(stocked.map((m) => sales[m] ?? 0));
        const normal = baseSales / stocked.length;
        const baseProfit = pySum(stocked.map((m) => profit[m] ?? 0));
        const margin = baseSales > 0 ? baseProfit / baseSales : 0;
        const empty = period.filter((m) => Object.hasOwn(stock, m) && stock[m] <= 0);
        const lost = pySum([...new Set(empty)].map((m) => Math.max(normal - (sales[m] ?? 0), 0)));
        if (lost <= 0) continue;
        out.push({
            kod: p.kod,
            nomi: p.nomi ?? "",
            kategoriya: p.kategoriya ?? "",
            emptyMonths: empty,
            normalMonthSales: pyRound(normal, 2),
            baseMonths: stocked.length,
            lostSales: pyRound(lost, 2),
            lostProfit: pyRound(lost * margin, 2),
        });
    }
    return out.sort((a, b) => b.lostSales - a.lostSales);
}
