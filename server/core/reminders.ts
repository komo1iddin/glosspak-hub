import "server-only";

import { logHub } from "./audit";
import { nowLocal } from "./dates";
import type { Db } from "./db";
import { exec, one, rows } from "./sql";

export const REMINDER_TEXT_MAX = 300;
export const REMINDER_SOURCES = ["manual", "ai"] as const;
export type ReminderSource = (typeof REMINDER_SOURCES)[number];
export const OPEN_REMINDERS_MAX = 50;

export type Reminder = { id: number; text: string; due: string; source: ReminderSource; createdAt: string };

export class ReminderError extends Error {
    constructor(public readonly code: "text" | "due" | "limit") {
        super(code);
    }
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function validDate(s: string): boolean {
    if (!ISO.test(s)) return false;
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function addReminder(db: Db, userId: number, input: { text: string; due: string; source?: ReminderSource }, now = new Date()): Reminder {
    const text = input.text.replace(/\s+/g, " ").trim();
    if (!text || [...text].length > REMINDER_TEXT_MAX) throw new ReminderError("text");
    if (!validDate(input.due)) throw new ReminderError("due");
    const open = Number(one(db, "SELECT COUNT(*) FROM reminders WHERE user_id = :u AND done_at IS NULL", { u: userId }) ?? 0);
    if (open >= OPEN_REMINDERS_MAX) throw new ReminderError("limit");
    const source = input.source ?? "manual";
    const createdAt = nowLocal(now);
    const id = Number(exec(db, "INSERT INTO reminders (user_id, text, due, source, created_at) VALUES (:u, :t, :d, :s, :c)", { u: userId, t: text, d: input.due, s: source, c: createdAt }).lastInsertRowid);
    logHub(db, userId, source === "ai" ? "reminder.add.ai" : "reminder.add", `#${id} ${input.due}: ${text.slice(0, 80)}`, now);
    return { id, text, due: input.due, source, createdAt };
}

export function openReminders(db: Db, userId: number, until?: string): Reminder[] {
    return rows<Reminder>(
        db,
        `SELECT id, text, due, source, created_at AS createdAt FROM reminders
          WHERE user_id = :u AND done_at IS NULL${until ? " AND due <= :until" : ""} ORDER BY due, id`,
        until ? { u: userId, until } : { u: userId },
    );
}

export function completeReminder(db: Db, userId: number, id: number, now = new Date()): boolean {
    const changed = exec(db, "UPDATE reminders SET done_at = :n WHERE id = :id AND user_id = :u AND done_at IS NULL", { n: nowLocal(now), id, u: userId }).changes > 0;
    if (changed) logHub(db, userId, "reminder.done", `#${id}`, now);
    return changed;
}
