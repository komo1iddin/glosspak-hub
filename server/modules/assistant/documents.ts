import "server-only";

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { AgentKit } from "@/server/core/agentTools";
import type { Locale } from "@/server/core/auth";
import { nowLocal } from "@/server/core/dates";
import type { ToolSpec } from "@/server/core/llm";
import { QueryError, ReadOnlyDB, type Cell } from "@/server/core/readonly";
import { writeBook, XLSX, type ColKind, type Sheet } from "@/server/core/xlsx";

import { ToolError } from "./loop";
import type { Masker } from "./mask";
import type { AssistantRules } from "./rules";

export const DOC_TOOL = "make_excel";
export const MAX_SHEETS = 6;
export const DOCUMENTS_URL = "/api/assistant/documents";
export const FILE_TYPES: Readonly<Record<string, string>> = {
    xlsx: XLSX,
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    pdf: "application/pdf",
    csv: "text/csv; charset=utf-8",
    png: "image/png",
    jpg: "image/jpeg",
    svg: "image/svg+xml",
    txt: "text/plain; charset=utf-8",
    md: "text/markdown; charset=utf-8",
};
export const FILE_NAME = new RegExp(`^[A-Za-z0-9_-]{1,60}-[0-9a-f]{8}\\.(${Object.keys(FILE_TYPES).join("|")})$`);

export const DOC_SPEC: ToolSpec = {
    name: DOC_TOOL,
    description:
        "Create an Excel (.xlsx) file the reader can download: an order list for a supplier, a report, a list of " +
        "customers or goods to act on. Use it when the reader asks for a file, a document, an Excel, an order, a report or a " +
        "list to send / print / work with. Each sheet is one read-only SQL SELECT over the same views as sql_query; " +
        "name the columns in the reader's language with AS (e.g. nomi AS \"Маҳсулот\"), order the rows, " +
        "and do NOT add LIMIT unless the reader wants only the top rows - the file may hold thousands of rows. " +
        "You do not see the rows: run the same query with sql_query first (with a LIMIT) to check it, then call this. " +
        "The file shows real customer names (you see aliases): select the customer name column as it is. " +
        "The result gives the download link: put it into your answer as a Markdown link on its own line, e.g. " +
        "[Buyurtma ro'yxati](/api/assistant/documents/12/Buyurtma-1a2b3c4d.xlsx), and say in one line what each sheet holds.",
    inputSchema: {
        type: "object",
        properties: {
            title: { type: "string", description: "file title in the reader's language, e.g. 'Koala буюртма, ноябрь 2026'" },
            sheets: {
                type: "array",
                description: `1 to ${MAX_SHEETS} sheets`,
                items: {
                    type: "object",
                    properties: {
                        name: { type: "string", description: "sheet name in the reader's language, at most 31 characters" },
                        sql: { type: "string", description: "the SELECT statement of this sheet" },
                    },
                    required: ["name", "sql"],
                    additionalProperties: false,
                },
            },
            notes: { type: "string", description: "lines for the first sheet: what the file is, the period, how the numbers are counted; empty string for none" },
        },
        required: ["title", "sheets", "notes"],
        additionalProperties: false,
    },
    strict: true,
};

export type Documents = { db: ReadOnlyDB; dir: string; url: string; mask: Masker; locale: Locale };

const root = (databasePath: string) => join(dirname(databasePath), "assistant", "documents");
export const chatDocumentsDir = (databasePath: string, chatId: number) => join(root(databasePath), String(chatId));

export function documents(dbPath: string, kit: AgentKit, rules: AssistantRules, chatId: number, mask: Masker, locale: Locale): Documents {
    const db = new ReadOnlyDB(dbPath, kit.views.map((v) => v.name), rules.documentMaxRows, rules.queryTimeoutS * 4);
    return { db, dir: chatDocumentsDir(dbPath, chatId), url: `${DOCUMENTS_URL}/${chatId}`, mask, locale };
}

export function slug(title: string): string {
    const s = translit(title.replace(/['ʻʼ’]/g, "")).replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    return s.slice(0, 60) || "hujjat";
}

const CYR: Record<string, string> = {
    а: "a", б: "b", в: "v", г: "g", ғ: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", қ: "q", л: "l", м: "m", н: "n",
    о: "o", ў: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "x", ҳ: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "",
    э: "e", ю: "yu", я: "ya",
};
const translit = (s: string) =>
    [...s]
        .map((ch) => {
            const low = ch.toLowerCase();
            const t = CYR[low];
            if (t === undefined) return ch;
            return ch === low ? t : t.charAt(0).toUpperCase() + t.slice(1);
        })
        .join("");

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function kind(values: Cell[]): ColKind {
    const seen = values.filter((v) => v !== null && v !== undefined);
    if (!seen.length) return "text";
    if (seen.every((v) => typeof v === "number")) {
        const nums = seen as number[];
        if (nums.every((v) => Number.isInteger(v))) return "int";
        return nums.every((v) => Math.abs(v) < 1) ? "ratio" : "money";
    }
    if (seen.every((v) => typeof v === "string" && ISO_DATE.test(v))) return "date";
    return "text";
}

const NOTES: Record<Locale, string> = { "uz-Cyrl": "Изоҳ", ru: "Пояснение" };

const sheetName = (raw: unknown, i: number) => String(raw ?? "").replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || `Varaq ${i}`;

export async function makeExcel(docs: Documents, args: Record<string, unknown>, now = new Date()): Promise<Record<string, unknown>> {
    const title = docs.mask.unmask(String(args.title ?? "").trim()) || "Hujjat";
    const specs = Array.isArray(args.sheets) ? (args.sheets as Record<string, unknown>[]) : [];
    if (!specs.length) throw new ToolError("Kamida bitta varaq (sheets) kerak");
    if (specs.length > MAX_SHEETS) throw new ToolError(`Ko'pi bilan ${MAX_SHEETS} ta varaq`);
    const sheets: Sheet[] = [];
    const summary: Record<string, unknown>[] = [];
    const used = new Set<string>();
    for (const [n, spec] of specs.entries()) {
        const i = n + 1;
        let name = sheetName(spec.name, i);
        while (used.has(name.toLowerCase())) name = `${name.slice(0, 28)} ${i}`;
        used.add(name.toLowerCase());
        let res;
        try {
            res = await docs.db.run(docs.mask.unmask(String(spec.sql ?? "")));
        } catch (exc) {
            if (exc instanceof QueryError) throw new ToolError(`'${name}' varag'i: ${exc.message}`);
            throw exc;
        }
        const cols = res.columns.map((c, j) => [c, c, kind(res.rows.map((r) => r[j]))] as Sheet["cols"][number]);
        sheets.push({ name, cols, rows: res.rows.map((r) => Object.fromEntries(res.columns.map((c, j) => [c, r[j]]))) });
        summary.push({ name, rows: res.rows.length, columns: res.columns, ...(res.truncated ? { truncated: true } : {}) });
    }
    const notes = String(args.notes ?? "")
        .split(/\r?\n/)
        .map((l) => docs.mask.unmask(l.trimEnd()))
        .filter((l) => l.trim());
    const made = nowLocal(now).slice(0, 10).split("-").reverse().join(".");
    const bytes = await writeBook(sheets, { title, notes: [made, ...notes], notesName: NOTES[docs.locale] ?? NOTES["uz-Cyrl"] });
    return { file: saveDocument(docs, title, bytes), title, sheets: summary, note: LINK_NOTE };
}

export const LINK_NOTE = "Put the file link into the answer as a Markdown link on its own line.";

export function saveDocument(docs: Pick<Documents, "dir" | "url">, title: string, bytes: Uint8Array): string {
    mkdirSync(docs.dir, { recursive: true });
    const file = `${slug(title)}-${randomBytes(4).toString("hex")}.xlsx`;
    writeFileSync(join(docs.dir, file), bytes);
    return `${docs.url}/${file}`;
}

export function saveGenerated(docs: Pick<Documents, "dir" | "url">, name: string, bytes: Uint8Array): string {
    const m = /^(.*?)\.([A-Za-z0-9]{1,5})$/.exec(name.trim());
    const ext = m?.[2].toLowerCase() ?? "";
    if (!FILE_TYPES[ext]) throw new ToolError(`'${name}' turidagi faylni saqlab bo'lmaydi`);
    mkdirSync(docs.dir, { recursive: true });
    const file = `${slug(m![1])}-${randomBytes(4).toString("hex")}.${ext}`;
    writeFileSync(join(docs.dir, file), bytes);
    return `${docs.url}/${file}`;
}

export function readDocument(databasePath: string, chatId: number, name: string): { bytes: Buffer; name: string; type: string } | null {
    const m = FILE_NAME.exec(name);
    if (!m) return null;
    const path = join(chatDocumentsDir(databasePath, chatId), name);
    if (!existsSync(path)) return null;
    return { bytes: readFileSync(path), name: `${name.replace(/-[0-9a-f]{8}\.[a-z]+$/, "")}.${m[1]}`, type: FILE_TYPES[m[1]] };
}

export function documentResponse(doc: { bytes: Buffer; name: string; type?: string }): Response {
    return new Response(new Uint8Array(doc.bytes), {
        headers: {
            "content-type": doc.type ?? XLSX, "cache-control": "private, no-store", "x-content-type-options": "nosniff",
            "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(doc.name)}`,
        },
    });
}

export function dropChatDocuments(databasePath: string, chatId: number): void {
    rmSync(chatDocumentsDir(databasePath, chatId), { recursive: true, force: true });
}
