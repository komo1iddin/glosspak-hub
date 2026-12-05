import { withScopedSession } from "@/server/core/api";
import { serveDocument } from "@/server/modules/assistant";

type Ctx = { params: Promise<{ chat: string; name: string }> };

export async function GET(req: Request, ctx: Ctx): Promise<Response> {
    const theme = new URL(req.url).searchParams.get("theme") === "dark" ? "dark" : "light";
    const p = await ctx.params;
    const chat = Number(p.chat);
    return withScopedSession(async (c) => serveDocument(c, Number.isInteger(chat) ? chat : -1, String(p.name), theme));
}
