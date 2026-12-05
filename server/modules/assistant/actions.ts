import "server-only";

import { today } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import type { ToolSpec } from "@/server/core/llm";
import { addReminder, ReminderError } from "@/server/core/reminders";

import type { ToolFn } from "./loop";
import type { Masker } from "./mask";

export const REMINDER_TOOL = "add_reminder";

export const REMINDER_SPEC: ToolSpec = {
    name: REMINDER_TOOL,
    description:
        "Save a reminder for the current user only (nobody else sees it, nothing is sent). Use it only when the user " +
        "explicitly asks to be reminded or to check something later. It appears on their home page on the due date. " +
        "text: one short imperative sentence in the user's language (what to check), names as the user wrote them. " +
        "due: the date as YYYY-MM-DD, today or later. After saving, tell the user the date in one sentence.",
    inputSchema: {
        type: "object",
        properties: {
            text: { type: "string", description: "what to do, max 300 characters" },
            due: { type: "string", description: "YYYY-MM-DD, today or later" },
        },
        required: ["text", "due"],
        additionalProperties: false,
    },
    strict: true,
};

export function reminderTool(db: Db, userId: number, mask: Masker, now = new Date()): ToolFn {
    return async (args) => {
        const due = String(args.due ?? "");
        if (due < today(now)) return { ok: false, error: "due date is in the past; ask the user for a date" };
        try {
            const r = addReminder(db, userId, { text: mask.unmask(String(args.text ?? "")), due, source: "ai" }, now);
            return { ok: true, id: r.id, due: r.due };
        } catch (exc) {
            if (exc instanceof ReminderError) return { ok: false, error: { text: "text is empty or too long", due: "due must be a real date YYYY-MM-DD", limit: "too many open reminders; ask the user to finish some first" }[exc.code] };
            throw exc;
        }
    };
}

export function withActions(enabled: { addReminder: boolean }, db: Db, userId: number | null | undefined, mask: Masker, specs: ToolSpec[], fns: Record<string, ToolFn>): ToolSpec[] {
    if (!enabled.addReminder || !userId) return specs;
    fns[REMINDER_TOOL] = reminderTool(db, userId, mask);
    return [...specs, REMINDER_SPEC];
}
