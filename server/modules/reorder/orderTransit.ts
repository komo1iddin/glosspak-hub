import "server-only";

import type { Db } from "@/server/core/db";

import { loadProfile, loadRules } from "./config";
import { shipmentsFromOrders } from "./shipments";

export const ORDER_SOURCE = "order";
export const ORDERED_STAGE = "ordered";

export const orderNote = (orderId: number) => `№${orderId}`;

export function syncApprovedTransit(db: Db): number {
    const rules = loadRules();
    return shipmentsFromOrders(db, rules, loadProfile(rules));
}
