import { redirect } from "@tanstack/react-router";
import { createMiddleware, createServerFn } from "@tanstack/react-start";

import { canSeeMargin, getRequestLocale, getSession, isPortalOnly, PORTAL, redactMargin, refreshSessionCookie, resolveRequestSession } from "@/server/core/auth";
import { ForbiddenError } from "@/server/core/errors";
import { loadMessages } from "@/server/core/i18n";
import { localizeNames } from "@/server/core/names";

import { DEFAULT_LOCALE, isLocale } from "@/lib/locale";

export const getRequestContext = createServerFn({ method: "GET" }).handler(async () => {
  const session = await getSession();
  return { session, locale: session?.locale ?? (await getRequestLocale()) };
});

export type IntlMessages = { [key: string]: string | IntlMessages };

export const getMessages = createServerFn({ method: "GET" })
  .validator((locale: unknown) => (isLocale(locale) ? locale : DEFAULT_LOCALE))
  .handler(async ({ data }) => loadMessages(data) as IntlMessages);

export const requireSession = createMiddleware({ type: "function" }).server(async ({ next, serverFnMeta }) => {
  const resolved = await resolveRequestSession();
  if (!resolved) throw redirect({ to: "/login" });
  if (isPortalOnly(resolved.session.grants)) throw redirect({ to: "/portal" });
  if (resolved.session.scope !== null && !SCOPED_FILES.has(fileOf(serverFnMeta?.filename))) throw new ForbiddenError("own customers only", { scope: "own_customers" });
  await refreshSessionCookie(resolved);
  const out = await next({ context: { session: resolved.session } });
  const result = (out as { result?: unknown }).result;
  if (result && typeof result === "object" && !(result instanceof Response)) {
    const named = localizeNames(result, resolved.session.locale);
    (out as { result?: unknown }).result = canSeeMargin(resolved.session.grants) ? named : redactMargin(named);
  }
  return out;
});

const SCOPED_FILES = new Set(["session", "shell", "hub", "two-factor", "users", "assistant-memory", "reminders", "usage", "customer-pages", "customer-collections"].map((n) => `src/fns/${n}.ts`));

const fileOf = (path: string | undefined) => {
  const p = (path ?? "").replaceAll("\\", "/");
  const i = p.lastIndexOf("src/fns/");
  return i < 0 ? "" : p.slice(i);
};

export const requirePortalSession = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const resolved = await resolveRequestSession();
  if (!resolved) throw redirect({ to: "/login" });
  if (!resolved.session.grants.includes(PORTAL)) throw redirect({ to: "/" });
  await refreshSessionCookie(resolved);
  return next({ context: { session: resolved.session, userId: resolved.userId } });
});
