import { readJson, withSession } from "@/server/core/api";
import { orderAction, orderFile } from "@/server/modules/reorder";
import { logHub } from "@/server/core/audit";

type Ctx = { params: Promise<{ id: string }> };

const idOf = async (ctx: Ctx) => {
    const id = Number((await ctx.params).id);
    return Number.isInteger(id) ? id : -1;
};

export async function GET(_req: Request, ctx: Ctx): Promise<Response> {
    const id = await idOf(ctx);
    return withSession((c) => orderFile(c, id));
}

export async function POST(req: Request, ctx: Ctx): Promise<Response> {
    const id = await idOf(ctx);
    return withSession(async (c) => {
        const body = await readJson(req);
        const res = await orderAction(c, id, body);
        const action = (body as { action?: unknown } | null)?.action;
        if (res.ok && (action === "review" || action === "approve" || action === "return")) logHub(c.db, c.userId, `koala_${action}`, `#${id}`);
        return res;
    });
}
