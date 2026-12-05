import { readJson, withScopedSession } from "@/server/core/api";
import { keyInfo, removeKey, saveKey } from "@/server/modules/assistant";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
    return withScopedSession(({ session }) => Response.json(keyInfo(session)));
}

export async function PUT(req: Request): Promise<Response> {
    return withScopedSession(async ({ session }) => {
        const r = await saveKey(session, await readJson(req));
        return r.ok ? Response.json({ ok: true }) : Response.json({ code: r.code }, { status: 422 });
    });
}

export async function DELETE(): Promise<Response> {
    return withScopedSession(({ session }) => {
        removeKey(session);
        return Response.json({ ok: true });
    });
}
