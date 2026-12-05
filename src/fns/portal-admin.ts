import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { findUser } from "@/server/core/auth";
import { today as todayOf } from "@/server/core/dates";
import { getHubDb } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { loadSettings } from "@/server/core/settings";
import { ADMIN_PERMISSION, createPortalUser, knownCategories, listAudit, listPortalUsers, MANAGEABLE, planMonths, setPortalActive, setPortalPassword, updatePortalUser } from "@/server/modules/portal";

import { requireSession } from "./session";

type Ctx = { session: { grants: string[] } };
const guard = (c: Ctx) => {
  if (!c.session.grants.includes(ADMIN_PERMISSION)) throw redirect({ to: "/" });
};
function failure(e: unknown): { ok: false; code: string } {
  if (e instanceof HubError) return { ok: false, code: e.code };
  throw e;
}
const actor = async (context: { session: { login: string } }) => {
  const db = await getHubDb(loadSettings().databasePath);
  return { db, actorId: findUser(db, context.session.login)?.id ?? 0 };
};

export const getPortalAdmin = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .handler(async ({ context }) => {
    guard(context);
    const db = await getHubDb(loadSettings().databasePath);
    return { users: listPortalUsers(db), categories: knownCategories(db), permissions: [...MANAGEABLE], planMonths: planMonths(todayOf()), audit: listAudit(db) };
  });

export type PortalAdminData = Awaited<ReturnType<typeof getPortalAdmin>>;

const password = z.string().min(1).max(256);

export const createPortalUserFn = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ login: z.string().min(1).max(64), password }))
  .handler(async ({ context, data }) => {
    guard(context);
    const { db, actorId } = await actor(context);
    try {
      return { ok: true as const, id: await createPortalUser(db, actorId, data.login, data.password) };
    } catch (e) {
      return failure(e);
    }
  });

export const updatePortalUserFn = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(
    z.object({
      id: z.number().int().positive(),
      grants: z.array(z.string().max(64)).max(20),
      scope: z.array(z.string().max(128)).max(100),
      plans: z.array(z.object({ month: z.string().max(7), amount: z.number().finite().nullable() })).max(12).optional(),
    }),
  )
  .handler(async ({ context, data }) => {
    guard(context);
    const { db, actorId } = await actor(context);
    try {
      updatePortalUser(db, actorId, data.id, { grants: data.grants, scope: data.scope, plans: data.plans });
      return { ok: true as const };
    } catch (e) {
      return failure(e);
    }
  });

export const setPortalPasswordFn = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ id: z.number().int().positive(), password }))
  .handler(async ({ context, data }) => {
    guard(context);
    const { db, actorId } = await actor(context);
    try {
      await setPortalPassword(db, actorId, data.id, data.password);
      return { ok: true as const };
    } catch (e) {
      return failure(e);
    }
  });

export const setPortalActiveFn = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ id: z.number().int().positive(), active: z.boolean() }))
  .handler(async ({ context, data }) => {
    guard(context);
    const { db, actorId } = await actor(context);
    try {
      setPortalActive(db, actorId, data.id, data.active);
      return { ok: true as const };
    } catch (e) {
      return failure(e);
    }
  });
