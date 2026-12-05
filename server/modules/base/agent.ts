import "server-only";

import type { AgentView } from "@/server/core/registry";

export function entries(): AgentView[] {
    return [
        {
            kind: "view",
            name: "v_stock_latest",
            description: "Stock now: one row = one product at one legal entity on the latest snapshot date.",
            columns: {
                kod: "product code (product link)",
                kategoriya: "product category",
                eron: "1 = a Koala product (imported from Iran)",
                sana: "snapshot date",
                ostatka: "quantity in stock (negative = receipt not posted yet in 1C; treat as 0)",
                qiymat:
                    "value of this stock at 1C cost, so'm, exact as in the 1C stock report. The ONLY source for 'how much money " +
                    "is in stock': SUM(qiymat) over the legal entities in scope. Never multiply ostatka by a unit cost",
                organizatsiya: "legal entity name",
            },
        },
        {
            kind: "view",
            name: "v_consumption_monthly",
            description:
                "Monthly outflow per product and legal entity, as the Koala order rule counts it. For sales analysis " +
                "prefer v_sales (it has customers and employees); use this one only for the order rule's view.",
            columns: {
                oy: "month, first day as 'YYYY-MM-DD'",
                rasxod: "quantity out",
                summa: "revenue, so'm",
                tannarx: "cost, so'm",
                foyda: "gross profit, so'm",
            },
        },
    ];
}
