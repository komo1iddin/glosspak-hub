import { z } from "zod";

import { readJson, withScopedSession } from "@/server/core/api";
import { telegramInfo, telegramLink, telegramSetAlerts, telegramSetDigest, telegramUnlink } from "@/server/modules/assistant";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
    return withScopedSession(async ({ db, settings, session, userId }) => Response.json(await telegramInfo(db, settings, session, userId)));
}

export async function POST(): Promise<Response> {
    return withScopedSession(async ({ db, settings, session, userId }) => Response.json(await telegramLink(db, settings, session, userId)));
}

const putSchema = z.object({ digestHour: z.number().int().min(0).max(23).nullable().optional(), digestMinute: z.number().int().min(0).max(59).optional(), alerts: z.array(z.string().max(40)).max(20).optional() });

export async function PUT(req: Request): Promise<Response> {
    return withScopedSession(async ({ db, session, userId }) => {
        const body = putSchema.safeParse(await readJson(req));
        if (!body.success) return Response.json({ code: "bad_request" }, { status: 400 });
        if (body.data.digestHour !== undefined) telegramSetDigest(db, session, userId, body.data.digestHour, body.data.digestMinute ?? 0);
        if (body.data.alerts) await telegramSetAlerts(db, session, userId, body.data.alerts);
        return Response.json({ ok: true });
    });
}

export async function DELETE(): Promise<Response> {
    return withScopedSession(({ db, session, userId }) => {
        telegramUnlink(db, session, userId);
        return Response.json({ ok: true });
    });
}
