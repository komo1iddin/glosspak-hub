import "server-only";

import type { AgentTool, AgentView } from "@/server/core/registry";

import { supplierTool } from "./supplierOrder";

const NOTES =
    "the rule's notes as a JSON array of codes with their numbers (dates are 'YYYY-MM-DD'): " +
    "no_sales = no sales in the months counted, no order needed; " +
    "enough = stock + goods on the way cover 3 months; " +
    "enough_check_transit {days} = covered, but the stock on hand lasts only `days` days - check when the goods on the way arrive; " +
    "late {days, leadFast, lead, gap, gapFast, gapFastPositive} = stock plus goods on the way last `days` days, delivery takes leadFast-lead days: even if " +
    "ordered today ~`gap` days without stock (with a short queue ~`gapFast` days, or none when gapFastPositive is false); " +
    "order_now {stockoutDate, lead} = time to order: stock plus goods on the way run out on stockoutDate, delivery up to `lead` days; " +
    "arrival_gap {stockoutDate, arrival, days} = stock on hand runs out on stockoutDate, goods on the way arrive about `arrival`: ~`days` days without stock; " +
    "arrival_unknown = goods are on the way but their arrival date is unknown; " +
    "planned {deadline} = order by `deadline` and recount the quantity that day; " +
    "negative_stock {stock} = 1C shows negative stock (sold before the receipt was posted), counted as 0";

export function entries(): (AgentView | AgentTool)[] {
    return [
        supplierTool(),
        {
            kind: "view",
            name: "v_reorder_latest",
            description:
                "The latest Koala order plan (goods imported from Iran; the Koala order plan page): one row per Koala product with " +
                "what to order now and why. The rule is the company's own; do not re-derive it.",
            columns: {
                hisob_sanasi: "date of the calculation",
                holat:
                    "status: Kechikkan (late: should have been ordered already), Hozir buyurtma (order now), Rejada " +
                    "(order later, planned), Yetarli (enough stock), Sotuv yo'q (no sales in the months counted)",
                holat_tartib: "status order, 1 = most urgent",
                kod: "product code (product link)",
                eng_kop_oy: "best month's quantity sold",
                maqsad_3_oy: "target stock = 3 months of the best month",
                ostatka: "stock now",
                yolda: "quantity already on the way",
                sof_ehtiyoj: "net need = target - stock - on the way",
                buyurtma: "quantity to order (rounded)",
                kunlik_rasxod: "average daily quantity sold",
                zaxira_kun: "days the stock lasts",
                tugash_sanasi: "date the stock runs out",
                buyurtma_muddati: "last day to order (lead time before the run-out)",
                izoh: NOTES,
                buyurtma_summa: "order value at average unit cost, so'm",
            },
        },
        {
            kind: "view",
            name: "v_reorder_history",
            description: "Every past Koala order calculation, one row per product per calculation (status and order over time).",
            columns: { hisob_id: "calculation id", hisob_sanasi: "date", holat: "status label", buyurtma: "quantity to order" },
        },
        {
            kind: "view",
            name: "v_reorder_orders",
            description:
                "Koala orders prepared by the import agent, one row per product per order. Status: draft (manager reviews), " +
                "reviewed (waits for the CEO), approved. Newest order has the highest buyurtma_id; compare a draft with the last approved order.",
            columns: {
                holat: "draft | reviewed | approved",
                hisobdagi_miqdor: "quantity from the calculation",
                buyurtma_miqdori: "final quantity after the manager's edit",
                ozgarish_sababi: "why the manager changed the quantity",
                summa: "final quantity x unit cost, so'm",
            },
        },
        {
            kind: "view",
            name: "v_in_transit",
            description: "Koala goods on the way from Iran (entered in the hub, not in 1C): one row per product, stage and source.",
            columns: {
                miqdor: "quantity",
                bosqich: "shipment stage: iran (in a warehouse in Iran), road (on the way), tashkent (arrived, not yet received in 1C)",
                kutilgan_sana: "expected arrival date",
            },
        },
    ];
}
