import "server-only";

import { existsSync } from "node:fs";
import { join } from "node:path";

import { configDir, parseYamlFile } from "../settings";

export type Schedule = {
    intervalMinutes: number;
    startHour: number;
    endHour: number;
    weekdays: number[];
};

export const DEFAULT_SCHEDULE: Schedule = { intervalMinutes: 60, startHour: 8, endHour: 20, weekdays: [1, 2, 3, 4, 5, 6] };

export function loadSchedule(hubYaml = join(configDir(), "hub.yaml")): Schedule {
    if (!existsSync(  hubYaml)) return { ...DEFAULT_SCHEDULE };
    const doc = (parseYamlFile(hubYaml) ?? {}) as Record<string, unknown>;
    const raw = (doc.sync ?? {}) as Record<string, unknown>;
    const hours = (raw.hours as unknown[] | undefined)?.length ? (raw.hours as unknown[]) : [DEFAULT_SCHEDULE.startHour, DEFAULT_SCHEDULE.endHour];
    return {
        intervalMinutes: Math.trunc(Number(raw.interval_minutes ?? DEFAULT_SCHEDULE.intervalMinutes)),
        startHour: Math.trunc(Number(hours[0])),
        endHour: Math.trunc(Number(hours[1])),
        weekdays: ((raw.weekdays as unknown[] | undefined) ?? DEFAULT_SCHEDULE.weekdays).map((d) => Math.trunc(Number(d))),
    };
}

export function loadReconcileHour(hubYaml = join(configDir(), "hub.yaml")): number {
    if (!existsSync(  hubYaml)) return DEFAULT_RECONCILE_HOUR;
    const doc = (parseYamlFile(hubYaml) ?? {}) as Record<string, unknown>;
    const raw = (doc.reconcile ?? {}) as Record<string, unknown>;
    if (raw.hour === null || raw.hour === false) return -1;
    const h = Math.trunc(Number(raw.hour ?? DEFAULT_RECONCILE_HOUR));
    return h >= 0 && h <= 23 ? h : DEFAULT_RECONCILE_HOUR;
}

export const DEFAULT_RECONCILE_HOUR = 6;

export type ReconcileWindow = { windowDays: number; deepWeekday: number; deepDays: number };

export const DEFAULT_RECONCILE_WINDOW: ReconcileWindow = { windowDays: 60, deepWeekday: 7, deepDays: 750 };

export function loadReconcileWindow(hubYaml = join(configDir(), "hub.yaml")): ReconcileWindow {
    if (!existsSync(  hubYaml)) return { ...DEFAULT_RECONCILE_WINDOW };
    const raw = (((parseYamlFile(hubYaml) ?? {}) as Record<string, unknown>).reconcile ?? {}) as Record<string, unknown>;
    const int = (v: unknown, d: number) => (Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : d);
    return {
        windowDays: int(raw.window_days, DEFAULT_RECONCILE_WINDOW.windowDays),
        deepWeekday: int(raw.deep_weekday, DEFAULT_RECONCILE_WINDOW.deepWeekday),
        deepDays: int(raw.deep_days, DEFAULT_RECONCILE_WINDOW.deepDays),
    };
}

export function reconcileDays(w: ReconcileWindow, now: Date): number {
    return (now.getDay() || 7) === w.deepWeekday ? Math.max(w.deepDays, w.windowDays) : w.windowDays;
}

export function reconcileDue(hour: number, now: Date, lastRunAt: string | null): boolean {
    if (hour < 0 || now.getHours() < hour) return false;
    const pad = (n: number) => String(n).padStart(2, "0");
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    return lastRunAt === null || lastRunAt.slice(0, 10) < today;
}

export function due(s: Schedule, now: Date, lastStart: Date | null): boolean {
    const weekday = now.getDay() || 7;
    if (s.intervalMinutes <= 0 || !s.weekdays.includes(weekday)) return false;
    if (!(s.startHour <= now.getHours() && now.getHours() < s.endHour)) return false;
    return lastStart === null || now.getTime() - lastStart.getTime() >= s.intervalMinutes * 60_000;
}

export function scheduleText(s: Schedule): string {
    if (s.intervalMinutes <= 0) return "avtomatik yangilash o'chirilgan";
    const n = s.intervalMinutes;
    const every = n === 60 ? "har soatda" : n % 60 === 0 ? `har ${n / 60} soatda` : `har ${n} daqiqada`;
    const hh = (h: number) => String(h).padStart(2, "0");
    return `${every}, ${hh(s.startHour)}:00–${hh(s.endHour)}:00`;
}
