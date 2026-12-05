import type { Translate } from "@/server/core/i18n";

import type { ReorderNote, Status } from "./engine";
import { dmy, dmyHm, pyG, thousands } from "./pyfmt";

export const NS = "modules.reorder";

export type ReorderWarning =
    | { code: "orgs_missing"; names: string[] }
    | { code: "stock_date"; stockDate: string; asOf: string }
    | { code: "transit_import"; at: string; file: string; products: number; total: number }
    | { code: "transit_stale"; days: number };

export function statusLabel(t: Translate, s: Status): string {
    return t(`${NS}.status.${s}`);
}

export function noteText(t: Translate, n: ReorderNote): string {
    const k = `${NS}.note.${n.code}`;
    switch (n.code) {
        case "no_sales":
        case "enough":
            return t(k);
        case "enough_check_transit":
            return t(k, { days: String(n.days) });
        case "late": {
            const v = { days: String(n.days), leadFast: String(n.leadFast), lead: String(n.lead), gap: String(n.gap) };
            return n.gapFastPositive ? t(k, { ...v, gapFast: String(n.gapFast) }) : t(`${NS}.note.lateFastOk`, v);
        }
        case "order_now":
            return t(k, { stockoutDate: dmy(n.stockoutDate), lead: String(n.lead) });
        case "planned":
            return t(k, { deadline: dmy(n.deadline) });
        case "negative_stock":
            return t(k, { stock: pyG(n.stock) });
        case "arrival_gap":
            return t(k, { stockoutDate: dmy(n.stockoutDate), arrival: dmy(n.arrival), days: String(n.days) });
        case "arrival_unknown":
            return t(k);
    }
}

export function notesText(t: Translate, notes: readonly ReorderNote[]): string {
    return notes.map((n) => noteText(t, n)).join(" ");
}

export function warningText(t: Translate, w: ReorderWarning): string {
    const k = `${NS}.warning.${w.code}`;
    switch (w.code) {
        case "orgs_missing":
            return t(k, { names: w.names.join(", ") });
        case "stock_date":
            return t(k, { stockDate: dmy(w.stockDate), asOf: dmy(w.asOf) });
        case "transit_import":
            return t(k, { at: dmyHm(w.at), file: w.file || t(`${NS}.warning.fileFallback`), products: String(w.products), total: thousands(w.total) });
        case "transit_stale":
            return t(k, { days: String(w.days) });
    }
}

export function legacyWarningText(w: ReorderWarning): string {
    switch (w.code) {
        case "orgs_missing":
            return `reorder.yaml scope.organizations: 1C'da bunday organizatsiya yo'q: ${w.names.join(", ")}`;
        case "stock_date":
            return `Ostatka ${dmy(w.stockDate)} holatiga olindi (${dmy(w.asOf)} uchun snapshot yo'q).`;
        case "transit_import":
            return (
                `Yo'ldagi tovar 1C'dan emas: Excel importi ${dmyHm(w.at)} ` +
                `(${w.file || "fayl"}; ${w.products} mahsulot, ${thousands(w.total)} dona)`
            );
        case "transit_stale":
            return `Yo'ldagi tovar importi ${w.days} kun oldin yuklangan - yangilang (Koala -> Yo'ldagi tovar).`;
    }
}
