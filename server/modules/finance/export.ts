import "server-only";

import { canSeeMargin, type Locale } from "@/server/core/auth";
import { translator, type Translate } from "@/server/core/i18n";
import { xlsxResponse, type Col } from "@/server/core/xlsx";

import { FinanceAccessError, type FinanceContext } from "./access";
import { ageRanges } from "./engine";
import { cashflowPage } from "./cashflow";
import { pnlPage } from "./pnl";
import { purchasesPage } from "./purchases";
import { overview, type DebtRow } from "./queries";
import { AGE_PARTS } from "./rules";

export const EXPORT_TABLES = ["rows", "suppliers", "cash", "items", "flow", "purchases", "advances", "prepaid"] as const;
export type ExportTable = (typeof EXPORT_TABLES)[number];

export type ExportOptions = { q?: string | null; overdue?: boolean; view?: "dearer" | "cheaper" | null; debtOnly?: boolean };

function matches(q: string | null | undefined, ...fields: (string | null | undefined)[]): boolean {
    const needle = (q ?? "").trim().toLocaleLowerCase();
    return !needle || fields.some((f) => (f ?? "").toLocaleLowerCase().includes(needle));
}

export function isExportTable(v: string): v is ExportTable {
    return (EXPORT_TABLES as readonly string[]).includes(v);
}

const P = "modules.finance";

export function ageLabels(t: Translate, days: readonly number[]): string[] {
    return ageRanges(days).map((r) => (r.to === null ? t(`${P}.age.over`, { from: r.from }) : t(`${P}.age.range`, { from: r.from, to: r.to })));
}

function advanceSheet(t: Translate, who: "customer" | "supplier", list: DebtRow[]): [Col[], Record<string, unknown>[]] {
    const cols: Col[] = [
        ["nomi", t(`${P}.excel.col.${who}`), "text"],
        ["guruh", t(`${P}.excel.col.group`), "text"],
        ["avans", t(`${P}.excel.col.${who === "customer" ? "advance" : "prepaid"}`), "money"],
    ];
    const got = list.filter((r) => r.avans > 0).sort((a, b) => b.avans - a.avans);
    return [cols, got.map((r) => ({ ...r, nomi: r.nomi ?? t(`${P}.name.unknown`) }))];
}

function debtSheet(t: Translate, c: FinanceContext, who: "customer" | "supplier", list: DebtRow[]): [Col[], Record<string, unknown>[]] {
    const labels = ageLabels(t, c.rules.ageDays);
    const cols: Col[] = [
        ["nomi", t(`${P}.excel.col.${who}`), "text"],
        ["guruh", t(`${P}.excel.col.group`), "text"],
        ["qarz", t(`${P}.excel.col.debt`), "money"],
        ...Array.from({ length: AGE_PARTS }, (_, i): Col => [`yosh${i}`, labels[i], "money"]),
        ["muddatiOtgan", t(`${P}.excel.col.overdue`), "money"],
        ["avans", t(`${P}.excel.col.advance`), "money"],
    ];
    return [cols, list.map((r) => ({ ...r, nomi: r.nomi ?? t(`${P}.name.unknown`) }))];
}

function sheet(t: Translate, c: FinanceContext, table: ExportTable, o: ExportOptions = {}): [Col[], Record<string, unknown>[]] {
    const col = (key: string) => t(`${P}.excel.col.${key}`);
    const named = (r: DebtRow) => matches(o.q, r.nomi ?? t(`${P}.name.unknown`), r.guruh);
    const debtors = (list: DebtRow[]) => list.filter((r) => (!o.debtOnly || r.qarz > 0) && (!o.overdue || r.muddatiOtgan > 0) && named(r));
    switch (table) {
        case "rows":
            return debtSheet(t, c, "customer", debtors(overview(c.db, c.orgs, c.rules).rows));
        case "suppliers":
            return debtSheet(t, c, "supplier", debtors(overview(c.db, c.orgs, c.rules).suppliers));
        case "advances":
            return advanceSheet(t, "customer", overview(c.db, c.orgs, c.rules).rows.filter(named));
        case "prepaid":
            return advanceSheet(t, "supplier", overview(c.db, c.orgs, c.rules).suppliers.filter(named));
        case "cash":
            return [
                [["org", col("org"), "text"], ["hisob", col("account"), "text"], ["tur", col("kind"), "text"], ["valyuta", col("currency"), "text"], ["summaVal", col("amountCur"), "money"], ["summa", col("amountUzs"), "money"]],
                overview(c.db, c.orgs, c.rules)
                    .cash.map((r) => ({ ...r, tur: t(`${P}.cashKind.${r.tur}`) }))
                    .filter((r) => matches(o.q, r.hisob, r.org, r.valyuta, r.tur)),
            ];
        case "items":
            return [
                [["guruh", col("group"), "text"], ["nomi", col("item"), "text"], ["summa", col("amount"), "money"], ["oldingi", col("prev"), "money"], ["ozgarish", col("change"), "pct"], ["ulush", col("shareOfSales"), "pct"]],
                pnlPage(c.db, c.orgs, c.dan, c.gacha, c.today, c.compare)
                    .items.map((r) => ({ ...r, guruh: t(`${P}.kind.${r.tur}`), nomi: r.nomi ?? t(`${P}.name.unnamed`) }))
                    .filter((r) => matches(o.q, r.nomi, r.guruh)),
            ];
        case "flow":
            return [
                [["nomi", col("item"), "text"], ["kirim", col("inflow"), "money"], ["chiqim", col("outflow"), "money"], ["sof", col("net"), "money"], ["oldingiSof", col("prevNet"), "money"]],
                cashflowPage(c.db, c.orgs, c.dan, c.gacha, c.today, c.compare)
                    .items.map((r) => ({ ...r, nomi: r.nomi ?? t(`${P}.name.noItem`) }))
                    .filter((r) => matches(o.q, r.nomi)),
            ];
        case "purchases":
            return [
                [
                    ["kategoriya", col("category"), "text"],
                    ["kod", col("code"), "text"],
                    ["nomi", col("name"), "text"],
                    ["miqdor", col("qty"), "int"],
                    ["summa", col("amount"), "money"],
                    ["narx", col("price"), "money"],
                    ["oldingiNarx", col("prevPrice"), "money"],
                    ["narxOzgarish", col("priceChange"), "pct"],
                    ["tasir", col("priceEffect"), "money"],
                ],
                purchasesPage(c.db, c.orgs, c.dan, c.gacha, c.today, c.compare)
                    .rows.filter((r) => (o.view === "dearer" ? (r.tasir ?? 0) > 0 : o.view === "cheaper" ? (r.tasir ?? 0) < 0 : true))
                    .sort((a, b) => (o.view === "dearer" ? (b.tasir ?? 0) - (a.tasir ?? 0) : o.view === "cheaper" ? (a.tasir ?? 0) - (b.tasir ?? 0) : 0))
                    .map((r) => ({ ...r, kategoriya: r.kategoriya ?? t(`${P}.name.noCategory`), nomi: r.nomi ?? t(`${P}.name.unknown`) }))
                    .filter((r) => matches(o.q, r.nomi, r.kod, r.kategoriya)),
            ];
    }
}

export async function exportTable(c: FinanceContext, table: ExportTable, locale: Locale, opts: ExportOptions = {}): Promise<Response> {
    const t = translator(locale, { compare: c.compare });
    if (table === "items" && !canSeeMargin(c.session.grants)) throw new FinanceAccessError("forbidden");
    const [cols, data] = sheet(t, c, table, opts);
    return xlsxResponse(`finance_${table}`, t(`${P}.excel.sheet.${table}`), cols, data);
}
