import { withSession } from "@/server/core/api";
import { load } from "@/server/core/registry";
import { status } from "@/server/core/system";

export async function GET(): Promise<Response> {
    return withSession(async ({ db }) => Response.json(status(db, await load())));
}
