import "server-only";

import type { ModuleManifest } from "@/server/core/registry";

import { commands } from "./cli";
import { events } from "./events";

export const manifest: ModuleManifest = {
    name: "portal",
    title: "Menejerlar portali",
    depends: ["base", "analytics", "finance"],
    tables: ["portal_scopes", "portal_orders", "portal_order_lines", "portal_audit", "portal_plans"],
    cli: commands,
    events,
    permissions: [
        ["portal", "Menejerlar portaliga kirish (faqat o'z kategoriyalari doirasida; hub'ga kirmaydi)"],
        ["portal.debtors", "Portal: o'z doirasidagi qarzdorlar ro'yxati"],
        ["portal.stock", "Portal: o'z doirasidagi ombor qoldig'i"],
        ["portal.sales", "Portal: o'z doirasidagi sotuv tarixi va statistika"],
        ["portal.orders", "Portal: buyurtma kiritish va o'z buyurtmalarini ko'rish"],
        ["portal.admin", "Portal boshqaruvi (hub'da): foydalanuvchi yaratish, ruxsat va doira berish, parol, jurnalni ko'rish"],
        ["portal.fulfil", "Portal: ombor mudiri, hamma menejerlarning buyurtmalarini ko'radi, qabul qiladi, rad etadi, 1C'da kiritildi deb belgilaydi"],
    ],
};

export { portalDebtors, SALES_MONTHS, type PortalDebtor, type PortalDebtors } from "./debtors";
export { applyAction, createOrder, CUSTOMER_MONTHS, getOrder, listOrders, MAX_LINES, MAX_QTY, newOrderCount, NEW_CUSTOMER_MAX, NOTE_MAX, ORDER_STATUSES, orderOptions, type OrderAction, type OrderDetail, type OrderInput, type OrderOptions, type OrderRow, type OrderStatus, type Viewer } from "./orders";
export { ADMIN_PERMISSION, createPortalUser, isManageable, listPortalUsers, MANAGEABLE, MIN_PASSWORD_LEN, setPortalActive, setPortalPassword, updatePortalUser, type PortalUser } from "./admin";
export { AUDIT_LIMIT, listAudit, logAudit, VIEW_EVERY_MIN, type AuditRow } from "./audit";
export { EVENT_KIND, FULFIL_PERMISSION } from "./events";
export { portalSales, resolvePeriod, DEFAULT_MONTHS, MAX_ROWS, type PortalSale, type PortalSales } from "./sales";
export { portalDashboard, DASHBOARD_MONTHS, DASHBOARD_TOP, type DashboardMonth, type PortalDashboard } from "./dashboard";
export { currentMonth, getPlans, MAX_PLAN, planMonths, PLAN_MONTHS_AHEAD, setPlans } from "./plans";
export { deltaOf, monthsBetween, portalStats, shiftMonth, STATS_MONTHS, TOP_N, type PortalStats, type StatsMonth, type StatsTop, type Totals } from "./stats";
export { portalStock, statusOf, type PortalStock, type PortalStockRow, type StockStatus } from "./stock";
export { knownCategories, narrow, scopeOf, setScope } from "./scope";
