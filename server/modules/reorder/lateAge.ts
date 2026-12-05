import "server-only";

import { addDays, today } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { loadYaml } from "@/server/core/settings";
import { rows } from "@/server/core/sql";

import { config } from "./config";
import { statusOfOrder } from "./views";

export const DEFAULT_STALE_LATE_DAYS = 30;

export function staleLateDays(): number {
    return config("config/modules/reorder.yaml#alerts", () => {
        const raw = ((loadYaml("modules/reorder.yaml") ?? {}) as Record<string, unknown>).alerts as Record<string, unknown> | undefined;
        const n = Math.trunc(Number(raw?.stale_late_days ?? DEFAULT_STALE_LATE_DAYS));
        return Number.isFinite(n) && n > 0 ? n : DEFAULT_STALE_LATE_DAYS;
    });
}

export type LateGroup = { products: number; orderAmount: number };
export type LateSplit = { fresh: LateGroup; stale: LateGroup; staleDays: number };

export function lateSplit(db: Db, asOf = today(), staleDays = staleLateDays()): LateSplit {
    const empty = (): LateGroup => ({ products: 0, orderAmount: 0 });
    const out: LateSplit = { fresh: empty(), stale: empty(), staleDays };
    const exists = rows<{ n: string }>(db, "SELECT name AS n FROM sqlite_master WHERE type = 'view' AND name = 'v_reorder_latest'").length > 0;
    if (!exists) return out;
    const cutoff = addDays(asOf, -staleDays);
    const all = rows<{ tartib: number; deadline: string | null; amount: number | null; qty: number | null }>(
        db,
        "SELECT holat_tartib AS tartib, buyurtma_muddati AS deadline, buyurtma_summa AS amount, buyurtma AS qty FROM v_reorder_latest",
    );
    for (const r of all.filter((x) => statusOfOrder(x.tartib) === "KECHIKKAN")) {
        const g = r.deadline !== null && r.deadline.slice(0, 10) < cutoff ? out.stale : out.fresh;
        g.products++;
        if ((r.qty ?? 0) > 0) g.orderAmount += r.amount ?? 0;
    }
    return out;
}
