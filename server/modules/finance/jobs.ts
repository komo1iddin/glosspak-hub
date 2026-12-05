import "server-only";

import { nowLocal } from "@/server/core/dates";
import { transaction } from "@/server/core/db";
import { errorMessage, HubError } from "@/server/core/errors";
import { recordSyncLog, type JobContext } from "@/server/core/jobs";
import { loadModuleConfig } from "@/server/core/settings";

import { parseFinanceRules, type FinanceRules } from "./rules";
import { lastOkDay, readCashflow, readPnl, readPurchases, runFinanceSync, type FinanceResult } from "./sync";

export function loadRules(): FinanceRules {
    return parseFinanceRules(loadModuleConfig("finance"));
}

export async function sync(ctx: JobContext): Promise<string[]> {
    const source = ctx.source;
    if (!source) throw new HubError("sync qadamiga manba (source) berilmagan");
    const log = `${source.name}:moliya`;
    const started = nowLocal();
    let res: FinanceResult | null = null;
    let err = "";
    try {
        const rules = loadRules();
        const since = lastOkDay(ctx.db, log);
        res = await runFinanceSync(ctx.db, source, ctx.asOf, rules, ctx.signal);
        const o = { full: ctx.fullHistory, since };
        const pnl = await readPnl(ctx.db, source, ctx.asOf, rules, o);
        const flow = await readCashflow(ctx.db, source, ctx.asOf, rules, o);
        const buy = await readPurchases(ctx.db, source, ctx.asOf, rules, o);
        ctx.signal?.throwIfAborted();
        const r = res;
        transaction(ctx.db, () => {
            [r.pnl_rows, r.pnl_months] = pnl();
            [r.cashflow_rows] = flow();
            [r.purchase_rows] = buy();
        });
    } catch (exc) {
        err = errorMessage(exc);
        throw exc;
    } finally {
        recordSyncLog(ctx.db, log, started, res, err);
    }
    return [
        `Moliya: pul qoldig'i ${res.cash_rows} hisob, mijoz qarzi ${res.receivable_rows}, yetkazib beruvchiga qarz ` +
            `${res.payable_rows} qator; daromad va rasxod ${res.pnl_rows}, pul oqimi ${res.cashflow_rows}, xaridlar ${res.purchase_rows} qator ` +
            `(${res.pnl_months} oy yangilandi)`,
    ];
}
