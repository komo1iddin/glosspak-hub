import "server-only";

import type { Db } from "@/server/core/db";
import type { ToolSpec } from "@/server/core/llm";
import { exec, one, rows } from "@/server/core/sql";

import { ToolError, type ToolFn } from "./loop";

export const REMEMBER = "remember";
export const FORGET = "forget";
export const MEMORY_MAX = 30;
export const MEMORY_TEXT_MAX = 300;
export const COMPANY_MAX = 4000;

export type MemoryRow = { id: number; text: string; createdAt: string };

export function memories(db: Db, userId: number): MemoryRow[] {
    return rows<MemoryRow>(db, "SELECT id, text, created_at AS createdAt FROM assistant_memories WHERE user_id = :u ORDER BY id", { u: userId });
}

export function addMemory(db: Db, userId: number, raw: string): number {
    const text = raw.replace(/\s+/g, " ").trim();
    if (!text) throw new ToolError("Empty memory text.");
    if (text.length > MEMORY_TEXT_MAX) throw new ToolError(`Memory text is longer than ${MEMORY_TEXT_MAX} characters: shorten it.`);
    const same = one<number>(db, "SELECT id FROM assistant_memories WHERE user_id = :u AND text = :t", { u: userId, t: text });
    if (same) return Number(same);
    const count = Number(one<number>(db, "SELECT COUNT(*) FROM assistant_memories WHERE user_id = :u", { u: userId }) ?? 0);
    if (count >= MEMORY_MAX) throw new ToolError(`The reader already has ${MEMORY_MAX} memories: forget an outdated one first.`);
    return Number(exec(db, "INSERT INTO assistant_memories (user_id, text) VALUES (:u, :t)", { u: userId, t: text }).lastInsertRowid);
}

export function dropMemory(db: Db, userId: number, id: number): boolean {
    return exec(db, "DELETE FROM assistant_memories WHERE id = :i AND user_id = :u", { i: id, u: userId }).changes > 0;
}

export function clearMemories(db: Db, userId: number): number {
    return exec(db, "DELETE FROM assistant_memories WHERE user_id = :u", { u: userId }).changes;
}

export function companyMemory(db: Db): string {
    return String(one<string>(db, "SELECT text FROM assistant_company_memory WHERE id = 1") ?? "");
}

export function setCompanyMemory(db: Db, userId: number, raw: string): void {
    const text = raw.replace(/\r\n?/g, "\n").trim().slice(0, COMPANY_MAX);
    exec(
        db,
        `INSERT INTO assistant_company_memory (id, text, updated_at, updated_by) VALUES (1, :t, CURRENT_TIMESTAMP, :u)
         ON CONFLICT(id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
        { t: text, u: userId },
    );
}

export function companySection(db: Db): string {
    return companyBlock(companyMemory(db));
}

export function companyBlock(text: string): string {
    return text ? `\n\n## Company memory\nWritten by the hub administrator: nicknames, internal terms, how people here talk. Use it to resolve names and terms; it is not a source of figures.\n\n${text}` : "";
}

export function memoryLine(list: readonly MemoryRow[]): string {
    if (!list.length) return "";
    return `\nReader memory (saved earlier at the reader's request; ids are for forget):\n${list.map((m) => `- [${m.id}] ${m.text}`).join("\n")}`;
}

export const REMEMBER_SPEC: ToolSpec = {
    name: REMEMBER,
    description:
        "Save one lasting note about this reader so later chats know it: who a nickname refers to, an internal term, a " +
        "preferred answer format, the reader's role. Call it when the reader asks you to remember something or states a " +
        "lasting preference; say in the answer that you saved it. One short sentence in the reader's language. Never save " +
        "hub figures, amounts or dates of data (those always come from the views), and never passwords or keys. The saved " +
        "notes are shown with every question under 'Reader memory'.",
    inputSchema: {
        type: "object",
        properties: { text: { type: "string", description: `the note, at most ${MEMORY_TEXT_MAX} characters` } },
        required: ["text"],
        additionalProperties: false,
    },
    strict: false,
};

export const FORGET_SPEC: ToolSpec = {
    name: FORGET,
    description:
        "Delete one saved note by its id from 'Reader memory' when the reader asks to forget it or it turned out wrong. " +
        "To change a note, forget it and remember the new text.",
    inputSchema: {
        type: "object",
        properties: { id: { type: "integer", description: "the note id shown in square brackets" } },
        required: ["id"],
        additionalProperties: false,
    },
    strict: false,
};

export type MemoryScope = { userId: number; write: boolean } | null;

export function memoryScope(userId: number | null | undefined, source: string): MemoryScope {
    return userId == null ? null : { userId, write: source !== "digest" };
}

export function memoryTools(db: Db, scope: MemoryScope): [ToolSpec[], Record<string, ToolFn>] {
    if (!scope?.write) return [[], {}];
    const { userId } = scope;
    return [
        [REMEMBER_SPEC, FORGET_SPEC],
        {
            [REMEMBER]: (args) => `Saved as memory [${addMemory(db, userId, String(args.text ?? ""))}].`,
            [FORGET]: (args) => {
                const id = Number(args.id);
                if (!dropMemory(db, userId, id)) throw new ToolError(`There is no memory [${id}] for this reader.`);
                return `Memory [${id}] deleted.`;
            },
        },
    ];
}
