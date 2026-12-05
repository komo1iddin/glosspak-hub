import { z } from "zod";

import { readJson, withScopedSession } from "@/server/core/api";
import { adminDismissContact, adminLink, adminRevoke, adminSettings, adminUnlink, setTelegramAllowed, telegramAdmin } from "@/server/modules/assistant";

export const dynamic = "force-dynamic";

const userSchema = z.object({ userId: z.number().int().positive() });
const postSchema = z.union([userSchema.extend({ allow: z.boolean() }), userSchema.extend({ link: z.literal(true) })]);
const putSchema = userSchema.extend({
    digestHour: z.number().int().min(0).max(23).nullable().optional(),
    digestMinute: z.number().int().min(0).max(59).optional(),
    alerts: z.array(z.string().max(40)).max(20).optional(),
    voice: z.boolean().optional(),
    revoke: z.literal(true).optional(),
});
const deleteSchema = z.union([userSchema, z.object({ tgUserId: z.number().int().positive() })]);

export async function GET(): Promise<Response> {
    return withScopedSession(async ({ db, settings, session }) => Response.json(await telegramAdmin(db, settings, session)));
}

export async function POST(req: Request): Promise<Response> {
    return withScopedSession(async ({ db, settings, session }) => {
        const body = postSchema.safeParse(await readJson(req));
        if (!body.success) return Response.json({ code: "bad_request" }, { status: 400 });
        if ("link" in body.data) return Response.json(await adminLink(db, settings, session, body.data.userId));
        await setTelegramAllowed(db, session, body.data.userId, body.data.allow);
        return Response.json({ ok: true });
    });
}

export async function PUT(req: Request): Promise<Response> {
    return withScopedSession(async ({ db, session }) => {
        const body = putSchema.safeParse(await readJson(req));
        if (!body.success) return Response.json({ code: "bad_request" }, { status: 400 });
        const { userId, revoke, ...patch } = body.data;
        if (revoke) adminRevoke(db, session, userId);
        await adminSettings(db, session, userId, patch);
        return Response.json({ ok: true });
    });
}

export async function DELETE(req: Request): Promise<Response> {
    return withScopedSession(async ({ db, session }) => {
        const body = deleteSchema.safeParse(await readJson(req));
        if (!body.success) return Response.json({ code: "bad_request" }, { status: 400 });
        if ("tgUserId" in body.data) adminDismissContact(db, session, body.data.tgUserId);
        else adminUnlink(db, session, body.data.userId);
        return Response.json({ ok: true });
    });
}
