import { addDays } from "@/server/core/dates";
import type { Translate } from "@/server/core/i18n";
import { pyRound, pySum } from "@/server/core/round";

import type { ReorderResult } from "./engine";
import { dm, dmy, shorten, thousands } from "./pyfmt";
import { leadTimeFast, leadTimeTypical, type ReorderRules } from "./rules";
import type { RunningOut } from "./signals";
import { NS, statusLabel } from "./texts";

const MAX_LINES = 15;
const SOON_DAYS = 14;

export type Overdue = { id: number; eta: string; days: number; qty: number };

export function formatSummary(
    t: Translate,
    results: readonly ReorderResult[],
    asOf: string,
    rules: ReorderRules,
    running: readonly RunningOut[] | null = null,
    overdue: readonly Overdue[] = [],
): string {
    const m = (k: string, v?: Record<string, string | number>) => t(`${NS}.telegram.${k}`, v);
    const late = results.filter((r) => r.status === "KECHIKKAN");
    const now = results.filter((r) => r.status === "HOZIR_BUYURTMA");
    const plan = results.filter((r) => r.status === "REJADA");
    const lines = [
        m("title", { date: dmy(asOf) }),
        m("arrival", { from: dm(addDays(asOf, leadTimeFast(rules))), to: dm(addDays(asOf, leadTimeTypical(rules))) }),
        "",
        `${statusLabel(t, "KECHIKKAN")}: ${late.length} | ${statusLabel(t, "HOZIR_BUYURTMA")}: ${now.length} | ${statusLabel(t, "REJADA")}: ${plan.length}`,
    ];
    const urgent = [...late, ...now];
    if (urgent.length) {
        lines.push("", m("urgent"));
        for (const r of urgent.slice(0, MAX_LINES)) {
            const cover = r.coverDays !== null ? m("days", { days: String(pyRound(r.coverDays)) }) : "-";
            lines.push(m("urgentLine", { code: r.code, name: shorten(r.name, 40, "..."), qty: thousands(r.orderQty), cover }));
        }
        if (urgent.length > MAX_LINES) lines.push(m("more", { count: String(urgent.length - MAX_LINES) }));
        lines.push(m("total", { qty: thousands(pySum(urgent.map((r) => r.orderQty))) }));
    }
    const soonLimit = addDays(asOf, SOON_DAYS);
    const soon = plan.filter((r) => r.orderDeadline && r.orderDeadline <= soonLimit);
    if (soon.length) {
        lines.push("", m("soon", { days: SOON_DAYS }));
        for (const r of soon.slice(0, MAX_LINES)) {
            lines.push(m("soonLine", { code: r.code, name: shorten(r.name, 40, "..."), deadline: dm(r.orderDeadline!), qty: thousands(r.orderQty) }));
        }
    }
    if (overdue.length) {
        lines.push("", m("overdue", { count: overdue.length }));
        for (const o of overdue.slice(0, MAX_LINES)) lines.push(m("overdueLine", { id: o.id, eta: dm(o.eta), days: o.days, qty: thousands(o.qty) }));
        if (overdue.length > MAX_LINES) lines.push(m("more", { count: String(overdue.length - MAX_LINES) }));
    }
    if (running?.length) {
        lines.push("", m("runningOut", { count: running.length }));
        for (const r of running.slice(0, MAX_LINES)) {
            lines.push(m("runningOutLine", { code: r.code, name: shorten(r.name, 40, "..."), days: String(Math.max(0, Math.floor(r.days))), qty: thousands(r.qty) }));
        }
        if (running.length > MAX_LINES) lines.push(m("more", { count: String(running.length - MAX_LINES) }));
    }
    return lines.join("\n");
}
