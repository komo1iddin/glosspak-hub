import "server-only";

import type { ModuleManifest } from "@/server/core/registry";

import { entries } from "./agent";
import { stockControl } from "./controls";
import { sync } from "./jobs";
import { meta, status, views } from "./views";
import { SALES_MARGIN, SYNC_RUN, USERS_ADMIN } from "./users";
import { dataQualityAgent } from "./agentDataQuality";

const TABLES = [
    "products",
    "customers",
    "employees",
    "departments",
    "organizations",
    "monthly_consumption",
    "stock_snapshots",
    "synced_months",
];

export const manifest: ModuleManifest = {
    name: "base",
    title: "Asosiy ma'lumotlar",
    tables: [...TABLES, "base_customer_notes"],
    copies: TABLES,
    views: ["v_consumption_monthly", "v_stock_latest"],
    viewSql: views,
    jobs: [{ name: "sync", run: sync, critical: true }],
    meta,
    status,
    agentTools: entries,
    agents: () => [dataQualityAgent()],
    permissions: [
        [USERS_ADMIN, "Hub foydalanuvchilarini boshqarish: qo'shish, ruxsat va rol berish, parolni tiklash, o'chirish"],
        [SYNC_RUN, "1C'dan yangilashni qo'lda ishga tushirish va bekor qilish (administratorga doim ruxsat)"],
        [SALES_MARGIN, "Marja, foyda va tannarxni ko'rish: sotuv, mijoz, mahsulot sahifalari, Excel va AI (sukutda faqat rahbar)"],
    ],
    controls: [stockControl],
};

export { canRunSync, changeOwnPassword, createHubUser, linkableEmployees, listHubUsers, setCustomerScope, resetHubPassword, ROLES, SALES_MARGIN, setDisplayName, setHubUserActive, SYNC_RUN, updateHubUser, USERS_ADMIN, type HubUser, type RoleId } from "./users";
export { addCustomerNote, customerNotes, NOTE_MAX, removeCustomerNote, type CustomerNote } from "./notes";
export { allOrgs, defaultKeys, defaultNames, resolve, type Organization } from "./orgs";
export * as schema from "./schema";
export { runSync, syncRefs, syncStockAt, type SyncResult } from "./sync";
export { CATEGORY, IRAN, IRAN_JOIN, NO_GROUP_SQL, ORG_NAME, POS_STOCK, productTotals, refName } from "./views";
