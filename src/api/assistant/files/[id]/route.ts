import { withScopedSession } from "@/server/core/api";
import { serveFile } from "@/server/modules/assistant";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx): Promise<Response> {
    const id = Number((await ctx.params).id);
    return withScopedSession(async (c) => serveFile(c, Number.isInteger(id) ? id : -1));
}
