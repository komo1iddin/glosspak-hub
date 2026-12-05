import "server-only";

import type { Translate } from "@/server/core/i18n";
import type { Col } from "@/server/core/xlsx";

import type { OrderLine } from "./queries";
import { notesText, NS, statusLabel } from "./texts";

const COLUMNS: [key: string, kind: Col[2]][] = [
    ["status", "text"],
    ["code", "text"],
    ["name", "text"],
    ["stock", "int"],
    ["inTransit", "int"],
    ["inTransitSource", "text"],
    ["maxMonth", "int"],
    ["coverDays", "int"],
    ["orderQty", "int"],
    ["orderAmount", "money"],
    ["stockoutDate", "date"],
    ["orderDeadline", "date"],
    ["notes", "text"],
];

export function exportColumns(t: Translate): Col[] {
    return COLUMNS.map(([key, kind]) => [key, t(`${NS}.export.col.${key}`), kind]);
}

export function exportRows(t: Translate, lines: readonly OrderLine[]): Record<string, unknown>[] {
    return lines.map((l) => ({
        ...l,
        status: statusLabel(t, l.status),
        inTransitSource: l.inTransitSources.map((s) => t(`${NS}.source.${s}`)).join(" + ") || null,
        notes: notesText(t, l.notes),
    }));
}
