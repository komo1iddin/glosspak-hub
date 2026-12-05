import { z } from "zod";

import { jsonError, readJson } from "@/server/core/api";
import { setLocale } from "@/server/core/auth";

const Body = z.object({ locale: z.enum(["uz-Cyrl", "ru"]) });

export async function POST(req: Request): Promise<Response> {
    const body = Body.safeParse(await readJson(req));
    if (!body.success) return jsonError("bad_request", 400);
    await setLocale(body.data.locale);
    return Response.json({ locale: body.data.locale });
}
