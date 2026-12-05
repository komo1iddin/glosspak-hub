import "server-only";

import { today } from "@/server/core/dates";
import type { ControlCheck } from "@/server/core/registry";
import { one, rows } from "@/server/core/sql";

export const stockControl: ControlCheck = async ({ db, source, asOf }) => {
    const recs = await source.stock(asOf >= today() ? null : asOf);
    const known = new Set(rows<{ key: string }>(db, "SELECT key FROM products").map((r) => r.key));
    const unknown = recs.filter((r) => !known.has(r.productKey)).reduce((a, r) => a + r.cost, 0);
    const latest = one<string>(db, "SELECT MAX(as_of) FROM stock_snapshots");
    return [
        {
            control: "stock_value",
            period: asOf,
            hub: latest ? (one<number>(db, "SELECT COALESCE(SUM(cost), 0) FROM stock_snapshots WHERE as_of = :d", { d: latest }) ?? 0) : 0,
            onec: recs.reduce((a, r) => a + r.cost, 0),
            note: [latest && latest !== asOf ? `hub_as_of=${latest}` : "", unknown ? `unknown_products=${Math.round(unknown)}` : ""].filter(Boolean).join(" "),
        },
    ];
};
