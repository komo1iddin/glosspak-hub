import { withScopedSession } from "@/server/core/api";

export async function GET(): Promise<Response> {
    return withScopedSession(({ session }) => Response.json(session));
}
