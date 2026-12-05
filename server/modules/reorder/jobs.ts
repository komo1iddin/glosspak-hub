import "server-only";

import { errorMessage } from "@/server/core/errors";
import { translator } from "@/server/core/i18n";
import type { JobContext } from "@/server/core/jobs";
import { sendReport } from "@/server/core/notify";

import { STATUSES } from "./engine";
import { formatSummary } from "./notify";
import { dmy } from "./pyfmt";
import { loadInTransit, loadIranCategories, loadIranProducts, loadProfile, loadRules } from "./config";
import { overdueShipments } from "./shipments";
import { runningOut } from "./signals";
import { calculate as calculateRun } from "./runner";
import { runReorderSync } from "./sync";
import { legacyWarningText } from "./texts";
import { LEGACY_STATUS_LABELS } from "./views";

export function sync(ctx: JobContext): string[] {
    ctx.signal?.throwIfAborted();
    const res = runReorderSync(ctx.db, loadIranProducts(), loadInTransit(), loadIranCategories());
    return [`Koala: Eron mahsulotlari ${res.iranProducts}, yo'lda ${res.inTransitRows}`, ...res.warnings.map((w) => `  ! ${w}`)];
}

export async function calculate(ctx: JobContext): Promise<string[]> {
    const rules = loadRules();
    ctx.signal?.throwIfAborted();
    const { run, results, warnings, path } = await calculateRun(ctx.db, ctx.asOf, rules, {
        reportsDir: ctx.settings.reportsDir,
        out: ctx.out,
        locale: ctx.settings.telegramLocale,
    });
    const counts = STATUSES.map((s) => `${LEGACY_STATUS_LABELS[s]}: ${results.filter((r) => r.status === s).length}`);
    const lines = [`Hisob #${run.id} (${dmy(ctx.asOf)}): ${counts.join(", ")}`, ...warnings.map((w) => `  ! ${legacyWarningText(w)}`), `Excel: ${path}`];
    if (ctx.telegram) {
        try {
            const running = runningOut(ctx.db, results, rules, loadProfile(rules));
            await sendReport(ctx.settings.telegramBotToken, ctx.settings.telegramChatId, formatSummary(translator(ctx.settings.telegramLocale), results, ctx.asOf, rules, running, overdueShipments(ctx.db, ctx.asOf)), path);
            lines.push("Telegram'ga yuborildi.");
        } catch (exc) {
            ctx.errors.push(`Koala buyurtma Telegram'ga yuborilmadi: ${errorMessage(exc)}`);
            lines.push(`  ! Telegram'ga yuborilmadi: ${errorMessage(exc)}`);
        }
    }
    return lines;
}
