import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { checkOwnCode, disableTotp, enableOwn, enrollment, findUser, hasTotp } from "@/server/core/auth";
import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";

import { requireSession } from "./session";

const me = async (login: string) => {
  const settings = loadSettings();
  const db = await getHubDb(settings.databasePath);
  const u = findUser(db, login);
  if (!u) throw new Error("no user");
  return { db, u, settings };
};

export const getTwoFactorFn = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .handler(async ({ context }) => {
    const { db, u, settings } = await me(context.session.login);
    return { enabled: hasTotp(db, u.id), required: settings.webRequire2fa };
  });

export const startTwoFactorFn = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .handler(async ({ context }) => {
    const { db, u, settings } = await me(context.session.login);
    if (hasTotp(db, u.id)) return { ok: false as const, code: "already" };
    return { ok: true as const, ...enrollment(settings.webSecretKey, u) };
  });

const Code = z.string().regex(/^\d{6}$/);

export const confirmTwoFactorFn = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ ticket: z.string().min(10).max(2000), code: Code }))
  .handler(async ({ context, data }) => {
    const { db, u, settings } = await me(context.session.login);
    return enableOwn(db, settings.webSecretKey, u.id, data.ticket, data.code) ? { ok: true as const } : { ok: false as const, code: "invalid_code" };
  });

export const disableTwoFactorFn = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ code: Code }))
  .handler(async ({ context, data }) => {
    const { db, u, settings } = await me(context.session.login);
    if (settings.webRequire2fa) return { ok: false as const, code: "required" };
    if (!checkOwnCode(db, settings.webSecretKey, u.id, data.code)) return { ok: false as const, code: "invalid_code" };
    disableTotp(db, u.id, u.id, "self");
    return { ok: true as const };
  });
