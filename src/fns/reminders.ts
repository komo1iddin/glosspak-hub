import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { findUser } from "@/server/core/auth";
import { today } from "@/server/core/dates";
import { getHubDb } from "@/server/core/db";
import { addReminder, completeReminder, openReminders, REMINDER_TEXT_MAX, ReminderError } from "@/server/core/reminders";
import { loadSettings } from "@/server/core/settings";

import { requireSession } from "./session";

const own = async (login: string) => {
  const db = await getHubDb(loadSettings().databasePath);
  return { db, userId: findUser(db, login)?.id ?? 0 };
};

export const getRemindersFn = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .handler(async ({ context }) => {
    const { db, userId } = await own(context.session.login);
    const day = today();
    const open = userId ? openReminders(db, userId) : [];
    return { today: day, due: open.filter((r) => r.due <= day), upcoming: open.filter((r) => r.due > day) };
  });

export const addReminderFn = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ text: z.string().max(REMINDER_TEXT_MAX * 2), due: z.string().max(10) }))
  .handler(async ({ context, data }) => {
    const { db, userId } = await own(context.session.login);
    if (!userId) return { ok: false as const, code: "text" };
    if (data.due < today()) return { ok: false as const, code: "due" };
    try {
      addReminder(db, userId, { text: data.text, due: data.due });
      return { ok: true as const };
    } catch (e) {
      if (e instanceof ReminderError) return { ok: false as const, code: e.code };
      throw e;
    }
  });

export const completeReminderFn = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ id: z.number().int().positive() }))
  .handler(async ({ context, data }) => {
    const { db, userId } = await own(context.session.login);
    return { ok: Boolean(userId) && completeReminder(db, userId, data.id) };
  });
