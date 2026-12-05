import { clearSessionCookie } from "@/server/core/auth";

export async function POST(): Promise<Response> {
    await clearSessionCookie();
    return Response.json({ ok: true });
}
