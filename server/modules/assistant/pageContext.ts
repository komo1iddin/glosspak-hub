import "server-only";

import { z } from "zod";

import type { Masker } from "./mask";
import type { PageInfo, Selection, StoredPage } from "./schema";

export const PAGE_MAX_BYTES = 4000;
export const SELECTION_TEXT_MAX = 2000;

const scalar = z.union([z.string().max(300), z.number(), z.boolean(), z.null()]);

export const pageSchema = z
    .object({
        route: z.string().max(200),
        title: z.string().max(120),
        filters: z.record(z.string().max(40), z.string().max(300)).refine((o) => Object.keys(o).length <= 30, "filters"),
        figures: z
            .array(z.object({ label: z.string().max(120), value: z.union([z.string().max(80), z.number()]), unit: z.string().max(24).optional(), period: z.string().max(60).optional(), note: z.string().max(120).optional() }))
            .max(30)
            .optional(),
    })
    .refine((p) => JSON.stringify(p).length <= PAGE_MAX_BYTES, "page too large");

export const selectionSchema = z.object({
    kind: z.enum(["text", "kpi", "row", "point", "section"]),
    label: z.string().max(200).optional(),
    text: z.string().max(SELECTION_TEXT_MAX).optional(),
    payload: z.record(z.string().max(40), scalar).refine((o) => Object.keys(o).length <= 20, "payload").optional(),
});

const esc = (s: string) => s.replaceAll("<", "‹");

function maskPayload(payload: Selection["payload"], mask: Masker): Selection["payload"] {
    if (!payload) return payload;
    return Object.fromEntries(Object.entries(payload).map(([k, v]) => [k, typeof v === "string" ? mask.text(v) : v]));
}

export function maskPage(page: PageInfo, mask: Masker): PageInfo {
    return {
        route: page.route,
        title: mask.text(page.title),
        filters: Object.fromEntries(Object.entries(page.filters).map(([k, v]) => [k, mask.text(v)])),
        ...(page.figures ? { figures: page.figures.map((f) => ({ ...f, label: mask.text(f.label), value: typeof f.value === "string" ? mask.text(f.value) : f.value, ...(f.note ? { note: mask.text(f.note) } : {}) })) } : {}),
    };
}

export function maskSelection(sel: Selection, mask: Masker): Selection {
    return {
        kind: sel.kind,
        ...(sel.label ? { label: mask.text(sel.label) } : {}),
        ...(sel.text ? { text: mask.text(sel.text) } : {}),
        ...(sel.payload ? { payload: maskPayload(sel.payload, mask) } : {}),
    };
}

export function selectionBlock(sel: Selection): string {
    const head = `<selected kind="${sel.kind}"${sel.label ? ` label="${esc(sel.label).replaceAll('"', "'")}"` : ""}>`;
    const lines: string[] = [];
    if (sel.text) lines.push(esc(sel.text));
    if (sel.payload) lines.push(...Object.entries(sel.payload).map(([k, v]) => `${esc(k)}: ${esc(String(v))}`));
    return [head, ...lines, "</selected>"].join("\n");
}

export function pageBlock(page: PageInfo): string {
    const lines = [`<page_context route="${esc(page.route).replaceAll('"', "'")}">`, `Page: ${esc(page.title)}`];
    const filters = Object.entries(page.filters);
    if (filters.length) lines.push(`Filters on screen: ${filters.map(([k, v]) => `${esc(k)}=${esc(v)}`).join("; ")}`);
    if (page.figures?.length) {
        lines.push("Figures on screen:");
        for (const f of page.figures) lines.push(`- ${esc(f.label)}: ${esc(String(f.value))}${f.unit ? ` ${esc(f.unit)}` : ""}${f.period ? ` (${esc(f.period)})` : ""}${f.note ? `, ${esc(f.note)}` : ""}`);
    }
    lines.push("</page_context>");
    return lines.join("\n");
}

export function pageBlocks(stored: StoredPage | null | undefined): string {
    if (!stored) return "";
    return [stored.page ? pageBlock(stored.page) : "", stored.selection ? selectionBlock(stored.selection) : ""].filter(Boolean).join("\n");
}

export function storedPage(page: PageInfo | null | undefined, selection: Selection | null | undefined): StoredPage | null {
    if (!page && !selection) return null;
    return { ...(page ? { page } : {}), ...(selection ? { selection } : {}) };
}
