import "server-only";

import { nowLocal } from "@/server/core/dates";
import { errorMessage, HubError } from "@/server/core/errors";
import { recordSyncLog, type JobContext } from "@/server/core/jobs";
import { loadYamlIfExists, yamlBool } from "@/server/core/settings";

import { runSync, type SyncResult } from "./sync";

function window(): [months: number, includeCurrent: boolean] {
    const raw = (loadYamlIfExists("modules/reorder.yaml").consumption ?? {}) as Record<string, unknown>;
    return [Math.trunc(Number(raw.months ?? 3)), yamlBool(raw.include_current_month, "reorder.yaml: consumption.include_current_month", false)];
}

export async function sync(ctx: JobContext): Promise<string[]> {
    const source = ctx.source;
    if (!source) throw new HubError("sync qadamiga manba (source) berilmagan");
    const [months, includeCurrent] = window();
    const started = nowLocal();
    let res: SyncResult | null = null;
    let err = "";
    try {
        res = await runSync(ctx.db, source, ctx.asOf, months, includeCurrent, ctx.signal);
    } catch (exc) {
        err = errorMessage(exc);
        throw exc;
    } finally {
        recordSyncLog(ctx.db, source.name, started, res, err);
    }
    return [
        `Sync (${source.name}) tugadi: mahsulot ${res.products}, ` +
            `rasxod qatorlari ${res.consumption_rows} [${res.months.join(", ")}], ostatka ${res.stock_rows}`,
        ...res.warnings.map((w) => `  ! ${w}`),
    ];
}
