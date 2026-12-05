import { withScopedSession } from "@/server/core/api";
import { load } from "@/server/core/registry";
import { defaultOrgNames, staleHours } from "@/server/core/settings";
import { meta, orgKeys } from "@/server/core/system";

export async function GET(): Promise<Response> {
    return withScopedSession(async ({ db }) => Response.json(meta(db, await load(), staleHours(), orgKeys(db, defaultOrgNames()))));
}
