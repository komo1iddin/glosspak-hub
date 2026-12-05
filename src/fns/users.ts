import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { listHubAudit, logHub } from "@/server/core/audit";
import { findUser } from "@/server/core/auth";
import { getHubDb, transaction } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { knownPermissions, load } from "@/server/core/registry";
import { loadSettings } from "@/server/core/settings";
import { changeOwnPassword, createHubUser, linkableEmployees, listHubUsers, resetHubPassword, ROLES, setCustomerScope, setDisplayName, setHubUserActive, updateHubUser, USERS_ADMIN } from "@/server/modules/base";

import { requireSession } from "./session";

type Ctx = { session: { login: string; grants: string[] } };
const guard = (c: Ctx) => {
  if (!c.session.grants.includes(USERS_ADMIN)) throw redirect({ to: "/" });
};
function failure(e: unknown): { ok: false; code: string } {
  if (e instanceof HubError) return { ok: false, code: e.code };
  throw e;
}
const ctxOf = async (c: Ctx) => {
  const db = await getHubDb(loadSettings().databasePath);
  return { db, actorId: findUser(db, c.session.login)?.id ?? 0, known: knownPermissions(await load()) };
};

export const getHubUsers = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .handler(async ({ context }) => {
    guard(context);
    const { db, actorId, known } = await ctxOf(context);
    const permissions = [...known.entries()].map(([id, description]) => ({ id, description }));
    const roles = Object.entries(ROLES).map(([id, list]) => ({ id, grants: list.filter((g) => known.has(g)) }));
    return { me: actorId, users: listHubUsers(db), permissions, roles, employees: linkableEmployees(db) };
  });

export type HubUsersData = Awaited<ReturnType<typeof getHubUsers>>;

const password = z.string().min(1).max(256);
const name = z.string().max(200);
const grantList = z.array(z.string().max(64)).max(50);

export const createHubUserFn = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ login: z.string().min(1).max(64), name, password, grants: grantList }))
  .handler(async ({ context, data }) => {
    guard(context);
    const { db, actorId, known } = await ctxOf(context);
    try {
      const id = await createHubUser(db, known, data);
      logHub(db, actorId, "user_create", `${data.login} ${[...data.grants].sort().join(",")}`);
      return { ok: true as const, id };
    } catch (e) {
      return failure(e);
    }
  });

export const updateHubUserFn = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ id: z.number().int().positive(), name, grants: grantList, employeeKey: z.string().max(36), ownCustomers: z.boolean() }))
  .handler(async ({ context, data }) => {
    guard(context);
    const { db, actorId, known } = await ctxOf(context);
    try {
      const before = listHubUsers(db).find((u) => u.id === data.id);
      transaction(db, () => {
        updateHubUser(db, known, actorId, data.id, data);
        setCustomerScope(db, data.id, data);
      });
      const after = listHubUsers(db).find((u) => u.id === data.id);
      const added = (after?.grants ?? []).filter((g) => !before?.grants.includes(g));
      const removed = (before?.grants ?? []).filter((g) => !after?.grants.includes(g));
      const scope = before?.employeeKey !== after?.employeeKey || before?.ownCustomers !== after?.ownCustomers ? [`scope=${after?.ownCustomers ? "own" : "all"}:${after?.employeeKey || "-"}`] : [];
      const parts = [...added.map((g) => `+${g}`), ...removed.map((g) => `-${g}`), ...(before?.name !== after?.name ? ["ism"] : []), ...scope];
      logHub(db, actorId, "user_update", `${after?.login ?? data.id} ${parts.join(" ")}`.trim());
      return { ok: true as const };
    } catch (e) {
      return failure(e);
    }
  });

export const resetHubPasswordFn = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ id: z.number().int().positive(), password }))
  .handler(async ({ context, data }) => {
    guard(context);
    const { db, actorId } = await ctxOf(context);
    try {
      await resetHubPassword(db, data.id, data.password);
      logHub(db, actorId, "user_password_reset", listHubUsers(db).find((u) => u.id === data.id)?.login ?? String(data.id));
      return { ok: true as const };
    } catch (e) {
      return failure(e);
    }
  });

export const setHubUserActiveFn = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ id: z.number().int().positive(), active: z.boolean() }))
  .handler(async ({ context, data }) => {
    guard(context);
    const { db, actorId } = await ctxOf(context);
    try {
      setHubUserActive(db, actorId, data.id, data.active);
      logHub(db, actorId, data.active ? "user_enable" : "user_disable", listHubUsers(db).find((u) => u.id === data.id)?.login ?? String(data.id));
      return { ok: true as const };
    } catch (e) {
      return failure(e);
    }
  });

export const setMyNameFn = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ name }))
  .handler(async ({ context, data }) => {
    const { db, actorId } = await ctxOf(context);
    try {
      setDisplayName(db, actorId, data.name);
      return { ok: true as const };
    } catch (e) {
      return failure(e);
    }
  });

export const changeMyPasswordFn = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ current: password, next: password }))
  .handler(async ({ context, data }) => {
    const { db, actorId } = await ctxOf(context);
    try {
      await changeOwnPassword(db, actorId, data.current, data.next);
      logHub(db, actorId, "password_change");
      return { ok: true as const };
    } catch (e) {
      return failure(e);
    }
  });

export const getHubAuditFn = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .handler(async ({ context }) => {
    guard(context);
    const { db } = await ctxOf(context);
    return { rows: listHubAudit(db) };
  });

export type HubAuditData = Awaited<ReturnType<typeof getHubAuditFn>>;

export const getMetricDefinitionsFn = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .handler(async ({ context }) => {
    guard(context);
    const { catalogue } = await import("@/server/core/metrics/query");
    return {
      rows: catalogue(await load()).map((d) => ({ id: d.id, unit: d.unit, dims: [...d.dims], permission: d.permission ? (typeof d.permission === "string" ? d.permission : d.permission.join(", ")) : null, ownScope: !!d.ownScope, pointInTime: !!d.pointInTime, definition: d.definition })),
    };
  });

export type MetricDefinitionsData = Awaited<ReturnType<typeof getMetricDefinitionsFn>>;
