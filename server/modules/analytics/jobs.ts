import "server-only";

import { nowLocal } from "@/server/core/dates";
import { errorMessage, HubError } from "@/server/core/errors";
import { recordSyncLog, type JobContext } from "@/server/core/jobs";

import { runDailySync } from "./daily";
import { loadAnalytics, loadDailyRules } from "./config";
import { seedDemo } from "./plans";
import { runAnalyticsSync, runWindowSync, type AnalyticsSyncResult } from "./sync";
import { CURRENT, periods, PREVIOUS } from "./window";

function sourceOf(ctx: JobContext) {
    if (!ctx.source) throw new HubError("sync qadamiga manba (source) berilmagan");
    return ctx.source;
}

export async function sync(ctx: JobContext): Promise<string[]> {
    const source = sourceOf(ctx);
    const started = nowLocal();
    let res: AnalyticsSyncResult | null = null;
    let err = "";
    try {
        res = await runAnalyticsSync(ctx.db, source, ctx.asOf, loadAnalytics(), ctx.fullHistory, ctx.signal);
    } catch (exc) {
        err = errorMessage(exc);
        throw exc;
    } finally {
        recordSyncLog(ctx.db, `${source.name}:analitika`, started, res, err);
    }
    return [
        `Analitika: mijoz ${res.customers}, xodim ${res.employees}, bo'lim ${res.departments}; ` +
            `sotuv qatorlari ${res.sales_rows} (${res.sales_months.length} oy yangilandi), ` +
            `oy oxiri ostatkasi ${res.stock_months.length} oy`,
    ];
}

async function logged<T extends object>(ctx: JobContext, name: string, run: () => Promise<T>): Promise<T> {
    const started = nowLocal();
    let res: T | null = null;
    let err = "";
    try {
        res = await run();
        return res;
    } catch (exc) {
        err = errorMessage(exc);
        throw exc;
    } finally {
        recordSyncLog(ctx.db, `${sourceOf(ctx).name}:${name}`, started, res, err);
    }
}

export async function daily(ctx: JobContext): Promise<string[]> {
    const source = sourceOf(ctx);
    const { rows, read } = await logged(ctx, "kunlik", async () => {
        const [rows, read] = await runDailySync(ctx.db, source, ctx.asOf, loadDailyRules(), ctx.signal);
        return { rows, read };
    });
    const seeded = source.name === "demo" ? seedDemo(ctx.db, ctx.asOf) : 0;
    return [`Kunlik sotuv: ${read} kun yangilandi (${rows} qator)`, ...(seeded ? [`Demo reja: ${seeded} katak`] : [])];
}

const dm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

export async function window(ctx: JobContext): Promise<string[]> {
    const rows = await logged(ctx, "oyna", () => runWindowSync(ctx.db, sourceOf(ctx), ctx.asOf, ctx.signal));
    const p = periods(ctx.asOf);
    const [a, b] = p[CURRENT];
    const [c, d] = p[PREVIOUS];
    return [`Joriy oy ${dm(a)}-${dm(b)} va o'tgan oy ${dm(c)}-${dm(d)}: ${rows[CURRENT]} + ${rows[PREVIOUS]} qator`];
}
