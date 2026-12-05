import { jsonError, withScopedSession } from "@/server/core/api";
import { ForbiddenError } from "@/server/core/errors";
import { allowed, chat, deleteChat, updateChat, updateChatSchema } from "@/server/modules/assistant";

type Ctx = { params: Promise<{ id: string }> };

const chatId = async (ctx: Ctx) => {
    const id = Number((await ctx.params).id);
    return Number.isInteger(id) ? id : -1;
};

export async function GET(_req: Request, ctx: Ctx): Promise<Response> {
    return withScopedSession(async ({ db, session, userId }) => {
        if (!allowed(session)) throw new ForbiddenError("AI yordamchiga ruxsat yo'q");
        const c = chat(db, userId, await chatId(ctx));
        return c ? Response.json(c) : jsonError("chat_not_found", 404);
    });
}

export async function DELETE(_req: Request, ctx: Ctx): Promise<Response> {
    return withScopedSession(async ({ db, session, userId, settings }) => {
        if (!allowed(session)) throw new ForbiddenError("AI yordamchiga ruxsat yo'q");
        return deleteChat(db, userId, await chatId(ctx), new Date(), settings.databasePath) ? Response.json({ ok: true }) : jsonError("chat_not_found", 404);
    });
}

export async function PATCH(req: Request, ctx: Ctx): Promise<Response> {
    return withScopedSession(async ({ db, session, userId }) => {
        if (!allowed(session)) throw new ForbiddenError("AI yordamchiga ruxsat yo'q");
        const body = updateChatSchema.safeParse(await req.json().catch(() => null));
        if (!body.success) return jsonError("bad_request", 400);
        return updateChat(db, userId, await chatId(ctx), body.data) ? Response.json({ ok: true }) : jsonError("chat_not_found", 404);
    });
}
