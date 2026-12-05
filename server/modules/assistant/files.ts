import "server-only";

import ExcelJS from "exceljs";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";

import type { Db } from "@/server/core/db";
import type { ContentBlockParam, DocRef, LLM, MessageParam } from "@/server/core/llm";
import { exec, rows } from "@/server/core/sql";

import type { AssistantRules } from "./rules";
import { AssistantError } from "./service";

export const FILES_PERMISSION = "assistant.files";

export type FileKind = "image" | "pdf" | "text";
export type FileRow = { id: number; name: string; type: string; size: number; kind: FileKind };

const IMAGE = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const ACCEPT = ".jpg,.jpeg,.png,.gif,.webp,.pdf,.csv,.txt,.xlsx";

export function kindOf(name: string, type: string): { kind: FileKind; mime: string; convert?: "xlsx" } | null {
    const ext = extname(name).toLowerCase();
    if (IMAGE.has(type)) return { kind: "image", mime: type };
    if ([".jpg", ".jpeg"].includes(ext)) return { kind: "image", mime: "image/jpeg" };
    if ([".png", ".gif", ".webp"].includes(ext)) return { kind: "image", mime: `image/${ext.slice(1)}` };
    if (type === "application/pdf" || ext === ".pdf") return { kind: "pdf", mime: "application/pdf" };
    if (type === XLSX || ext === ".xlsx") return { kind: "text", mime: XLSX, convert: "xlsx" };
    if (type === "text/csv" || type === "text/plain" || ext === ".csv" || ext === ".txt") return { kind: "text", mime: type || "text/plain" };
    return null;
}

const filesDir = (databasePath: string) => join(dirname(databasePath), "assistant", "files");

export async function xlsxText(bytes: Uint8Array, maxRows: number): Promise<string> {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
    const parts: string[] = [];
    wb.eachSheet((ws) => {
        const lines: string[] = [];
        let total = 0;
        ws.eachRow({ includeEmpty: false }, (row) => {
            total += 1;
            if (lines.length >= maxRows) return;
            const values = (row.values as unknown[]).slice(1).map((v) => cell(v));
            lines.push(values.join("\t"));
        });
        const cut = total > maxRows ? `\n[${total - maxRows} more rows not included]` : "";
        parts.push(`## Sheet: ${ws.name} (${total} rows)\n${lines.join("\n")}${cut}`);
    });
    return parts.join("\n\n");
}

function cell(v: unknown): string {
    if (v === null || v === undefined) return "";
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === "object") {
        const o = v as { result?: unknown; text?: unknown; richText?: { text: string }[] };
        if (o.result !== undefined) return cell(o.result);
        if (typeof o.text === "string") return o.text;
        if (Array.isArray(o.richText)) return o.richText.map((r) => r.text).join("");
        return JSON.stringify(v);
    }
    return String(v).replace(/[\t\n\r]+/g, " ");
}

function textCut(text: string, maxRows: number): string {
    const lines = text.split(/\r?\n/);
    return lines.length > maxRows ? `${lines.slice(0, maxRows).join("\n")}\n[${lines.length - maxRows} more lines not included]` : text;
}

export async function saveUpload(db: Db, o: { databasePath: string; rules: AssistantRules; userId: number; name: string; type: string; bytes: Uint8Array }): Promise<FileRow> {
    const k = kindOf(o.name, o.type);
    if (!k) throw new AssistantError(`Bu fayl turi qo'llanmaydi: ${o.name}`, "file_type", { name: o.name });
    if (o.bytes.length > o.rules.files.maxMb * 1024 * 1024) throw new AssistantError(`Fayl juda katta: ${o.name}`, "file_size", { name: o.name, mb: o.rules.files.maxMb });
    let text: string | null = null;
    if (k.convert === "xlsx") {
        try {
            text = await xlsxText(o.bytes, o.rules.files.maxTextRows);
        } catch {
            throw new AssistantError(`Excel faylni o'qib bo'lmadi: ${o.name}`, "file_unreadable", { name: o.name });
        }
    } else if (k.kind === "text") text = textCut(new TextDecoder("utf-8").decode(o.bytes), o.rules.files.maxTextRows);
    const dir = filesDir(o.databasePath);
    mkdirSync(dir, { recursive: true });
    const rel = `${randomUUID()}${extname(o.name).toLowerCase()}`;
    writeFileSync(join(dir, rel), o.bytes);
    const id = Number(
        exec(db, "INSERT INTO assistant_files (user_id, name, type, size, kind, path, text) VALUES (:u, :n, :t, :s, :k, :p, :x)", {
            u: o.userId, n: o.name.slice(0, 255), t: k.mime, s: o.bytes.length, k: k.kind, p: rel, x: text,
        }).lastInsertRowid,
    );
    return { id, name: o.name, type: k.mime, size: o.bytes.length, kind: k.kind };
}

type Stored = { id: number; name: string; type: string; size: number; kind: FileKind; path: string; text: string | null; file_id: string | null; message_id: number | null };

const own = (db: Db, userId: number | null, ids: number[]): Stored[] =>
    ids.length
        ? rows<Stored>(
              db,
              `SELECT id, name, type, size, kind, path, text, file_id, message_id FROM assistant_files
                WHERE id IN (${ids.map(Number).join(",")}) AND user_id IS :u AND deleted_at IS NULL ORDER BY id`,
              { u: userId },
          )
        : [];

export async function prepare(db: Db, llm: LLM, o: { databasePath: string; rules: AssistantRules; userId: number | null; ids: number[] }): Promise<number[]> {
    const ids = [...new Set(o.ids)];
    if (ids.length > o.rules.files.maxPerMessage) throw new AssistantError("Fayllar ko'p", "file_count", { max: o.rules.files.maxPerMessage });
    const files = own(db, o.userId, ids);
    if (files.length !== ids.length || files.some((f) => f.message_id !== null)) throw new AssistantError("Fayl topilmadi", "file_not_found");
    for (const f of files) {
        if (f.kind === "text" || f.file_id) continue;
        const bytes = readFileSync(join(filesDir(o.databasePath), f.path));
        const fileId = await llm.upload({ name: f.name, type: f.type, bytes });
        exec(db, "UPDATE assistant_files SET file_id = :f WHERE id = :id", { f: fileId, id: f.id });
    }
    return ids;
}

export function attach(db: Db, ids: number[], messageId: number): void {
    if (ids.length) exec(db, `UPDATE assistant_files SET message_id = :m WHERE id IN (${ids.map(Number).join(",")})`, { m: messageId });
}

const docUrls = new WeakMap<object, string>();

export function blocks(db: Db, ids: number[], userId: number | null): ContentBlockParam[] {
    return own(db, userId, ids).flatMap((f): ContentBlockParam[] => {
        const doc = (b: ContentBlockParam): ContentBlockParam[] => {
            docUrls.set(b, `/api/assistant/files/${f.id}`);
            return [b];
        };
        if (f.kind === "text") return doc({ type: "document", source: { type: "text", media_type: "text/plain", data: f.text ?? "" }, title: f.name, citations: { enabled: true } });
        if (!f.file_id) return [];
        if (f.kind === "image") return [{ type: "image", source: { type: "file", file_id: f.file_id } }];
        return doc({ type: "document", source: { type: "file", file_id: f.file_id }, title: f.name, citations: { enabled: true } });
    });
}

export function docRefs(messages: readonly MessageParam[]): DocRef[] {
    const out: DocRef[] = [];
    for (const m of messages) {
        if (!Array.isArray(m.content)) continue;
        for (const b of m.content) if (b.type === "document") out.push({ title: b.title ?? "", url: docUrls.get(b) ?? null });
    }
    return out;
}

export function byMessage(db: Db, messageIds: number[]): Map<number, (FileRow & { messageId: number })[]> {
    const out = new Map<number, (FileRow & { messageId: number })[]>();
    if (!messageIds.length) return out;
    const list = rows<FileRow & { message_id: number }>(
        db,
        `SELECT id, name, type, size, kind, message_id FROM assistant_files WHERE message_id IN (${messageIds.map(Number).join(",")}) AND deleted_at IS NULL ORDER BY id`,
    );
    for (const f of list) out.set(f.message_id, [...(out.get(f.message_id) ?? []), { id: f.id, name: f.name, type: f.type, size: f.size, kind: f.kind, messageId: f.message_id }]);
    return out;
}

export function readOwn(db: Db, databasePath: string, userId: number, id: number): { bytes: Uint8Array; type: string; name: string } | null {
    const f = own(db, userId, [id])[0];
    if (!f) return null;
    return { bytes: readFileSync(join(filesDir(databasePath), f.path)), type: f.type, name: f.name };
}

export function dropChatFiles(db: Db, databasePath: string, chatId: number, at: string): string[] {
    const list = rows<{ id: number; path: string; file_id: string | null }>(
        db,
        `SELECT f.id, f.path, f.file_id FROM assistant_files f JOIN assistant_messages m ON m.id = f.message_id
          WHERE m.chat_id = :c AND f.deleted_at IS NULL`,
        { c: chatId },
    );
    for (const f of list) {
        rmSync(join(filesDir(databasePath), f.path), { force: true });
        exec(db, "UPDATE assistant_files SET deleted_at = :n WHERE id = :id", { n: at, id: f.id });
    }
    return list.flatMap((f) => (f.file_id ? [f.file_id] : []));
}

export function messageBlocks(db: Db, messageId: number): ContentBlockParam[] {
    const ids = rows<{ id: number; user_id: number | null }>(db, "SELECT id, user_id FROM assistant_files WHERE message_id = :m AND deleted_at IS NULL ORDER BY id", { m: messageId });
    return ids.length ? blocks(db, ids.map((r) => r.id), ids[0].user_id) : [];
}
