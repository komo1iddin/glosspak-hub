import { withScopedSession } from "@/server/core/api";
import { uploadFile } from "@/server/modules/assistant";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
    return withScopedSession(async (ctx) => uploadFile(ctx, req));
}
