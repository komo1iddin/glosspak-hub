import "server-only";

import type { AgentKit } from "@/server/core/agentTools";
import type { Locale } from "@/server/core/auth";
import type { Db } from "@/server/core/db";
import { systemBlock, type SystemBlock } from "@/server/core/llm";
import { one } from "@/server/core/sql";

import { linksSection } from "./links";
import { companySection } from "./memory";
import { pageBlocks } from "./pageContext";
import type { PageInfo, Selection } from "./schema";

export function viewColumns(db: Db, view: string): string[] {
    return db.$client
        .prepare(`SELECT * FROM "${view.replaceAll('"', '""')}" LIMIT 0`)
        .columns()
        .map((c) => c.name);
}

const CATALOGUE = [
    "# Figures",
    "Every figure comes from the metric catalogue: call metric_catalog to see the metrics and their definitions, then",
    "metric_query (a metric for a window, by a dimension, filtered, compared) or metric_insight (why it changed, who made",
    "the change, concentration, unusual months or customers, trend change). Use the modules' own tools where they fit.",
    "Never estimate or compute a figure yourself. When the catalogue cannot answer (a tool returns cannot_compute, or no",
    "metric fits the question), say so plainly: you cannot compute it, and the Hub administrator can add the definition.",
    "Under the answer name the source of every figure: metric, period and filter.",
].join("\n");

export function schema(db: Db, kit: AgentKit): string {
    if (!kit.views.length) return CATALOGUE;
    const lines = [CATALOGUE, "", "# Data you can query with sql_query (SQLite, read-only views; administrators only: prefer the catalogue)", ""];
    for (const v of kit.views) {
        lines.push(`## ${v.name}`, v.description);
        for (const col of viewColumns(db, v.name)) {
            const meaning = v.columns[col];
            lines.push(meaning ? `- ${col}: ${meaning}` : `- ${col}`);
        }
        lines.push("");
    }
    if (kit.tools.length) lines.push("Module tools (the company's own rules) are listed with the tools; prefer them where they fit.");
    return lines.join("\n").trim();
}

export function system(db: Db, kit: AgentKit, rulesText: string): SystemBlock[] {
    return [systemBlock(`${rulesText}\n\n${linksSection()}${companySection(db)}`.trim()), systemBlock(schema(db, kit), true)];
}

export type Focus = {
    customer?: { key: string; alias: string } | null;
    product?: string | null;
    dan?: string | null;
    gacha?: string | null;
    page?: PageInfo | null;
    selection?: Selection | null;
};

const LANGUAGE: Record<Locale, string> = { "uz-Cyrl": "Uzbek in Cyrillic script", ru: "Russian" };

function lastRefresh(db: Db): string | null {
    const v = one<string>(db, "SELECT finished_at FROM sync_log WHERE status = 'ok' ORDER BY id DESC LIMIT 1");
    return v ? String(v).replace("T", " ").slice(0, 16) : null;
}

export const TELEGRAM_NOTE =
    "This question comes from Telegram: the reader is the company head reading on a phone. For this answer the " +
    "following overrides the Format section. Write in the reader's language, in short plain sentences, no report " +
    "phrasing, no headings, no bold labels like 'Fact:' or 'Hypothesis:'. Build the answer from these parts, in " +
    "this order, with an empty line between them, and leave out a part that has nothing to say: " +
    "(1) THE ANSWER: 1-2 short lines with the direct answer (main figure in **bold**), then the exact period and what " +
    "is left out (e.g. '1–15 ноябрь vs 1–15 октябрь, only GLOSSPAK, today excluded'). " +
    "(2) THE TABLE: whenever the answer compares 2 or more people, customers, products or periods on 2 or more " +
    "figures, or ranks 4 or more items, ONE Markdown table (Telegram draws a real table): first column the name " +
    "(short: 'SHOP', not 'SHOP \"EXAMPLE TRADE\" MCHJ'), at most 4 columns, at most 8 rows, short column names " +
    "with the unit ('Sotuv, млн'), rounded numbers. Never retell the table in words. " +
    "(3) WHY: a bulleted list of 2-4 lines, one per person, customer or product that drives the result, each " +
    "'- **Name**: what happened' in one short sentence with AT MOST ONE number. Never a paragraph with several " +
    "figures; if a line needs more numbers, they belong in the table. Put a guess in *italic* in words " +
    "('*тахминимча ...*' / '*похоже, ...*'). " +
    "(4) WARNING: at most one line starting with '>', only for a number that cannot be trusted or a data limit that " +
    "could change the conclusion (e.g. '> BRAND X margin 99% is not reliable: cost is probably missing in 1C'). " +
    "Do NOT end with a question in the text: the next steps go only into the <followups> block, which becomes " +
    "buttons under your answer. Other Telegram marks, each only where its meaning fits: ++underline++ for the one " +
    "number or deadline the reader must act on (at most one); ~~strikethrough~~ for a superseded figure; `monospace` " +
    "for codes the reader may copy (product kod, document number); a date as [31 октябрь](time:2026-10-31) or " +
    "[15 ноябрь 14:30](time:2026-11-15T14:30) (Tashkent time); ||spoiler|| never for business data; external links " +
    "as [text](https://...). Round sums (1,00 млрд, 200 млн). Keep the whole answer under about 14 lines, table rows included.";

export const VOICE_NOTE =
    "The question was dictated and turned into text by speech recognition: lowercase, no punctuation, and words may be " +
    "misheard, especially names, months and numbers. Read it for the most likely meaning: match person and customer " +
    "names to the closest names in the data (check with a query), and if the month, person or request is still unclear, " +
    "ask instead of guessing.";

export function context(db: Db, opts: { today: string; orgNames: string[] | null; orgsChosen?: boolean; goods?: string; locale: Locale; focus?: Focus; channel?: "telegram" | "telegram_voice" }): string {
    const parts = [`Today: ${opts.today}.`];
    const refreshed = lastRefresh(db);
    if (refreshed) parts.push(`Data last copied from 1C: ${refreshed}.`);
    if (opts.orgNames?.length && opts.orgsChosen) {
        parts.push(`The reader picked these legal entities (column organizatsiya): ${opts.orgNames.join(", ")}. Count only them unless the question asks for others; do not ask which legal entity.`);
    } else if (opts.orgNames?.length) {
        parts.push(
            `The hub's default legal entities (column organizatsiya) are ${opts.orgNames.join(", ")}; the reader did NOT choose them, ` +
                "and other legal entities may exist in the data. Follow the legal-entity rule in the Clarifying questions section.",
        );
    } else {
        parts.push("The reader looks at all legal entities together.");
    }
    if (opts.goods) parts.push(`The reader has picked goods: ${opts.goods}. Limit the answer to them unless asked otherwise.`);
    const f = opts.focus ?? {};
    if (f.customer) parts.push(`The question is asked from the card of customer ${f.customer.alias} (mijoz_key ${f.customer.key}).`);
    if (f.product) parts.push(`The question is asked from the card of product kod ${f.product}.`);
    if (f.dan || f.gacha) parts.push(`The page shows the period ${f.dan ?? "..."} to ${f.gacha ?? "..."} (YYYY-MM); use it unless the question names another.`);
    if (opts.channel === "telegram" || opts.channel === "telegram_voice") parts.push(TELEGRAM_NOTE);
    if (opts.channel === "telegram_voice") parts.push(VOICE_NOTE);
    parts.push(`Answer in the language and script the question is written in (Uzbek in Cyrillic, Uzbek in Latin, or Russian); if the question does not show it, in ${LANGUAGE[opts.locale]}.`);
    const blocks = pageBlocks({ page: f.page ?? undefined, selection: f.selection ?? undefined });
    return `[Context: ${parts.join(" ")}]${blocks ? `\n${blocks}` : ""}`;
}
