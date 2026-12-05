import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { getHubDb } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { loadSettings } from "@/server/core/settings";
import { addPromise, cancelPromise, customerCollections, setFlag, setLimit } from "@/server/modules/finance";

import { customerOf } from "./customer-pages";
import { requireSession } from "./session";

const canWork = (s: { scope: string | null; grants: string[] }) => s.scope !== null || s.grants.includes("finance") || s.grants.includes("finance.receivables");

export const getCustomerCollections = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(z.object({ key: z.string().min(1).max(64) }))
  .handler(async ({ data, context }) => {
    const db = await getHubDb(loadSettings().databasePath);
    if (!customerOf(db, data.key, context.session.scope) || !canWork(context.session)) return null;
    return { ...customerCollections(db, data.key), canLimit: context.session.grants.includes("finance") };
  });

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("promise"), promisedOn: day, amount: z.number().positive().max(1e13).nullable(), note: z.string().max(255) }),
  z.object({ action: z.literal("cancelPromise"), id: z.number().int().positive() }),
  z.object({ action: z.literal("flag"), flag: z.enum(["dispute", "negotiation"]).nullable(), until: day.nullable(), note: z.string().max(255) }),
  z.object({ action: z.literal("limit"), amount: z.number().positive().max(1e13).nullable() }),
]);

export const saveCustomerCollections = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ key: z.string().min(1).max(64), change: action }))
  .handler(async ({ data, context }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const s = context.session;
    if (!customerOf(db, data.key, s.scope) || !canWork(s)) return { ok: false as const, code: "not_found" };
    const c = data.change;
    try {
      if (c.action === "promise") addPromise(db, { customerKey: data.key, promisedOn: c.promisedOn, amount: c.amount, note: c.note, user: s.login });
      else if (c.action === "cancelPromise") cancelPromise(db, data.key, c.id);
      else if (c.action === "flag") setFlag(db, { customerKey: data.key, flag: c.flag, until: c.until, note: c.note, user: s.login });
      else {
        if (!s.grants.includes("finance")) return { ok: false as const, code: "forbidden" };
        setLimit(db, { customerKey: data.key, amount: c.amount, user: s.login });
      }
      return { ok: true as const };
    } catch (e) {
      if (e instanceof HubError) return { ok: false as const, code: e.code };
      throw e;
    }
  });
