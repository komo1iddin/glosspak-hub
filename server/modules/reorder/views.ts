import "server-only";

import { CATEGORY, IRAN, IRAN_JOIN, productTotals } from "@/server/modules/base";

import { STATUS_PRIORITY, STATUSES, type Status } from "./engine";
import { TRANSIT_SQL } from "./shipments";

export const LEGACY_STATUS_LABELS: Readonly<Record<Status, string>> = Object.freeze({
    KECHIKKAN: "Kechikkan",
    HOZIR_BUYURTMA: "Hozir buyurtma",
    REJADA: "Rejada",
    YETARLI: "Yetarli",
    SOTUV_YOQ: "Sotuv yo'q",
});

export function statusOfOrder(order: number): Status {
    return STATUSES[order - 1];
}

function statusCase(): string {
    const label = STATUSES.map((s) => `WHEN '${s}' THEN '${LEGACY_STATUS_LABELS[s].replaceAll("'", "''")}'`).join(" ");
    const order = STATUSES.map((s) => `WHEN '${s}' THEN ${STATUS_PRIORITY[s] + 1}`).join(" ");
    return `CASE l.status ${label} END AS holat, CASE l.status ${order} END AS holat_tartib`;
}

export function views(): Record<string, string> {
    return {
        v_reorder_latest: `
            SELECT r.id AS hisob_id, r.as_of AS hisob_sanasi,
                   ${statusCase()},
                   l.code AS kod, l.name AS nomi, ${CATEGORY} AS kategoriya, ${IRAN} AS eron,
                   l.max_month AS eng_kop_oy, l.target_qty AS maqsad_3_oy,
                   l.stock AS ostatka, l.in_transit AS yolda, l.net_need AS sof_ehtiyoj,
                   l.order_qty AS buyurtma, l.daily_rate AS kunlik_rasxod,
                   l.cover_days AS zaxira_kun, l.stockout_date AS tugash_sanasi,
                   l.order_deadline AS buyurtma_muddati, l.comment AS izoh,
                   t.unit_cost AS birlik_tannarx, l.order_qty * t.unit_cost AS buyurtma_summa
            FROM reorder_lines l
            JOIN reorder_runs r ON r.id = l.run_id
            LEFT JOIN products p ON p.key = l.product_key
            ${IRAN_JOIN}
            LEFT JOIN (${productTotals()}) t ON t.product_key = l.product_key
            WHERE l.run_id = (SELECT MAX(id) FROM reorder_runs)
        `,
        v_reorder_history: `
            SELECT r.id AS hisob_id, r.as_of AS hisob_sanasi, ${statusCase()},
                   l.code AS kod, l.name AS nomi, l.stock AS ostatka, l.order_qty AS buyurtma
            FROM reorder_lines l JOIN reorder_runs r ON r.id = l.run_id
        `,
        v_in_transit: `
            SELECT p.code AS kod, p.name AS nomi, t.qty AS miqdor, t.stage AS bosqich, t.eta AS kutilgan_sana,
                   t.note AS izoh, t.source AS manba, i.imported_at AS import_vaqti, i.filename AS fayl, t.ordered_on AS buyurtma_sanasi,
                   t.shipment_id AS yuk
            FROM (${TRANSIT_SQL}) t JOIN products p ON p.key = t.product_key
            LEFT JOIN in_transit_imports i ON i.id = t.import_id
        `,
        v_in_transit_imports: `
            SELECT id, imported_at AS import_vaqti, filename AS fayl, username AS foydalanuvchi,
                   rows AS qatorlar, products AS mahsulotlar, total_qty AS jami
            FROM in_transit_imports
        `,
        v_reorder_orders: `
            SELECT o.id AS buyurtma_id, o.as_of AS sana, o.status AS holat, o.reviewed_by AS korib_chiqdi,
                   o.approved_by AS tasdiqladi, o.approved_at AS tasdiq_vaqti, l.code AS kod, l.name AS nomi,
                   l.calc_qty AS hisobdagi_miqdor, l.final_qty AS buyurtma_miqdori, l.edit_reason AS ozgarish_sababi,
                   ROUND(l.unit_cost * l.final_qty) AS summa
            FROM reorder_orders o JOIN reorder_order_lines l ON l.order_id = o.id
            WHERE o.status <> 'superseded'
        `,
    };
}
