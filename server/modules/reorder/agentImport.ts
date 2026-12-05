import "server-only";

import { parseDateTime } from "@/server/core/dates";
import { translator } from "@/server/core/i18n";
import type { AgentDef, AgentFinding, AgentOutcome } from "@/server/core/registry";
import { staleHours } from "@/server/core/settings";
import { one } from "@/server/core/sql";
import type { Db } from "@/server/core/db";

import { APPROVE_PERMISSION, createDraft, heldOpenOrder, lastApproved, REVIEW_PERMISSION } from "./orders";
import { loadProfile, loadRules } from "./config";
import { loadCatalog, packOrder, supplierRequest } from "./packing";
import { orderLines, type OrderLine } from "./queries";
import { latestRun, runResults } from "./service";
import { overdueShipments } from "./shipments";
import { evaluateNewRule } from "./signals";
import { NS } from "./texts";
import { SUPPLIER_TOOL } from "./supplierOrder";

export const KOALA_AGENT = "koala_import";

export const KOALA_CODES = ["late", "order_now", "planned_due", "new_in_order", "qty_changed", "transit_overdue", "ordered_not_in_transit", "new_rule_only"] as const;

const QTY_CHANGE = 0.3;

export function draftLines(lines: readonly OrderLine[], nextRun: string | null): OrderLine[] {
    return lines.filter(
        (l) => l.orderQty > 0 && (l.status === "KECHIKKAN" || l.status === "HOZIR_BUYURTMA" || (l.status === "REJADA" && nextRun !== null && l.orderDeadline !== null && l.orderDeadline <= nextRun)),
    );
}

export const KOALA_CHAT_VIEWS = [
    "v_reorder_latest", "v_reorder_history", "v_reorder_orders", "v_in_transit", "v_in_transit_imports",
    "v_stock_latest", "v_stock_monthly", "v_consumption_monthly", "v_product_stats", "v_sales",
    "v_analytics_daily_sales", "v_analytics_sales_window", "v_finance_cash", "v_finance_payables",
];

export function koalaDynamic(findings: AgentFinding[], db: Db): { template: string; values: Record<string, string> }[] {
    const name = (code: string) => one<string>(db, "SELECT name FROM products WHERE code = :c", { c: code }) ?? code;
    const out: { template: string; values: Record<string, string> }[] = [];
    const late = findings.find((f) => f.code === "late");
    if (late) out.push({ template: "lateReason", values: { code: late.ref, name: name(late.ref) } });
    const qty = findings.find((f) => (f.code === "qty_changed" || f.code === "new_in_order" || f.code === "order_now") && f.ref !== late?.ref);
    if (qty) out.push({ template: "explainQty", values: { code: qty.ref, name: name(qty.ref) } });
    return out;
}

export function koalaAgent(): AgentDef {
    return {
        id: KOALA_AGENT,
        title: "Koala import agenti",
        permissions: [REVIEW_PERMISSION, APPROVE_PERMISSION],
        chat: { views: KOALA_CHAT_VIEWS, tools: ["cash_outlook", SUPPLIER_TOOL], dynamic: koalaDynamic },
        brief: { allowLatin: ["Koala", "KOALA", "Excel"] },
        async run(ctx): Promise<AgentOutcome> {
            const { db, asOf } = ctx;
            const synced = parseDateTime(one<string>(db, "SELECT MAX(finished_at) FROM sync_log WHERE status = 'ok'"));
            if (!synced || Date.now() - synced.getTime() > staleHours() * 3_600_000) return { status: "skipped", reason: "stale_data" };
            const run = latestRun(db);
            if (!run || run.asOf !== asOf) return { status: "skipped", reason: "no_run" };
            if (heldOpenOrder(db)) return { status: "skipped", reason: "open_order" };
            const lines = orderLines(db);
            const rules = loadRules();
            const profile = loadProfile(rules);
            const fresh = evaluateNewRule(db, runResults(db, run.id), rules, profile);
            const byCode = new Map((fresh ?? []).map((n) => [n.code, n]));
            const oldPick = draftLines(lines, ctx.nextRun);
            const inOld = new Set(oldPick.map((l) => l.code));
            const newOnly = lines.filter((l) => !inOld.has(l.code) && (byCode.get(l.code)?.runningOut ?? false) && (byCode.get(l.code)?.qty ?? 0) > 0);
            const primaryNew = profile.rule === "new" && fresh !== null;
            const unit = (l: OrderLine) => (l.orderAmount !== null && l.orderQty > 0 ? l.orderAmount / l.orderQty : null);
            const pick = [...oldPick, ...newOnly].map((l) => {
                if (!primaryNew) return l;
                const q = byCode.get(l.code)?.qty ?? 0;
                const u = unit(l);
                return { ...l, orderQty: q, orderAmount: u === null ? null : u * q };
            });
            const alt = new Map(
                pick.map((l) => {
                    const n = byCode.get(l.code);
                    const other = primaryNew ? (lines.find((x) => x.code === l.code)?.orderQty ?? 0) : (n?.qty ?? 0);
                    return [l.code, { qty: other, rate: n?.rate ?? 0, abc: n?.abc ?? "C" }];
                }),
            );
            const prev = lastApproved(db);
            const prevQty = new Map(prev?.lines.map((l) => [l.code, l.finalQty]) ?? []);
            const findings: AgentFinding[] = [];
            for (const l of pick) {
                const data = { qty: l.orderQty, stockoutDate: l.stockoutDate, deadline: l.orderDeadline, coverDays: l.coverDays };
                findings.push({ code: l.status === "KECHIKKAN" ? "late" : l.status === "HOZIR_BUYURTMA" ? "order_now" : "planned_due", ref: l.code, data });
                const before = prevQty.get(l.code);
                if (prev && before === undefined) findings.push({ code: "new_in_order", ref: l.code, data: { qty: l.orderQty } });
                else if (before !== undefined && before > 0 && Math.abs(l.orderQty - before) / before >= QTY_CHANGE) {
                    findings.push({ code: "qty_changed", ref: l.code, data: { qty: l.orderQty, previous: before } });
                }
            }
            for (const l of newOnly) {
                const n = byCode.get(l.code);
                findings.push({ code: "new_rule_only", ref: l.code, data: { qty: n?.qty ?? 0, days: n?.days === null || n?.days === undefined ? null : Math.floor(n.days), abc: n?.abc ?? null } });
            }
            const late = overdueShipments(db, asOf);
            for (const sh of late) findings.push({ code: "transit_overdue", ref: `№${sh.id}`, data: { qty: sh.qty, eta: sh.eta, days: sh.days, stage: sh.stage } });
            const supplierRequests = late.map((sh) => ({ shipment: sh.id, text: supplierRequest(sh) }));
            if (prev && !one<number>(db, "SELECT 1 FROM reorder_shipments WHERE order_id = :id", { id: prev.id })) {
                findings.push({ code: "ordered_not_in_transit", ref: `№${prev.id}`, data: { qty: prev.lines.reduce((a, l) => a + l.finalQty, 0), approvedAt: prev.approvedAt?.slice(0, 10) ?? null } });
            }
            const snapshot = { leadDays: profile.leadDays, reviewDays: profile.reviewDays, safetyDays: { ...profile.safetyDays }, internalPartners: [...profile.internalPartners] };
            const orderId = pick.length
                ? createDraft(db, { runId: run.id, asOf, agentRunId: ctx.runId, lines: pick, extra: { rule: primaryNew ? "new" : "old", profile: snapshot, alt } })
                : null;
            const packing = packOrder(pick.map((l) => ({ code: l.code, qty: l.orderQty })), loadCatalog(), profile.truckKg);
            const source = {
                stockDate: run.asOf,
                openShipments: one<number>(db, "SELECT COUNT(*) FROM reorder_shipments WHERE closed_by IS NULL") ?? 0,
                rule: primaryNew ? "new" : "old",
                newRule: fresh === null ? "no_history" : "ok",
                leadDays: profile.leadDays,
                safetyDays: snapshot.safetyDays,
                oldCountsInternal: profile.internalPartners.length > 0,
                packing,
            };
            const amount = pick.reduce((a, l) => a + Math.round(l.orderAmount ?? 0), 0);
            const input = {
                asOf, nextRun: ctx.nextRun, orderId,
                totals: { products: pick.length, qty: pick.reduce((a, l) => a + l.orderQty, 0), amount },
                source,
                supplierRequests,
                counts: Object.fromEntries(KOALA_CODES.map((c) => [c, findings.filter((f) => f.code === c).length])),
                lines: pick.slice(0, 40).map((l) => ({ code: l.code, name: l.name, status: l.status, qty: l.orderQty, otherRuleQty: alt.get(l.code)?.qty ?? null, amount: l.orderAmount === null ? null : Math.round(l.orderAmount), stockoutDate: l.stockoutDate, deadline: l.orderDeadline })),
                previousOrder: prev ? { id: prev.id, approvedAt: prev.approvedAt?.slice(0, 10) ?? null, products: prev.lines.length } : null,
            };
            return {
                status: orderId ? "waiting" : "ok", input, findings,
                ...(orderId ? { ref: { kind: "reorder_order", id: orderId } } : {}),
                notify: (locale, brief) => {
                    const t = translator(locale);
                    const head = orderId
                        ? t(`${NS}.agent.draft`, { id: orderId, products: pick.length, amount: new Intl.NumberFormat("ru-RU").format(amount) })
                        : t(`${NS}.agent.none`);
                    const requests = supplierRequests.length ? [t(`${NS}.agent.requests`, { count: supplierRequests.length }), ...supplierRequests.map((r) => r.text)].join("\n\n") : null;
                    return [head, brief, requests].filter(Boolean).join("\n\n");
                },
            };
        },
    };
}
