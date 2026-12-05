import "server-only";

import type { Db } from "@/server/core/db";
import type { MessageParam } from "@/server/core/llm";
import { rows } from "@/server/core/sql";

import { messageBlocks } from "./files";
import { selectionBlock } from "./pageContext";
import type { StoredPage } from "./schema";

export function history(db: Db, chatId: number, pairs: number, open: (s: string) => string = (s) => s): MessageParam[] {
    const msgs = rows<{ id: number; role: string; text: string; status: string; page: string | null }>(db, "SELECT id, role, text, status, page FROM assistant_messages WHERE chat_id = :c AND superseded_at IS NULL ORDER BY id", { c: chatId });
    const out: [number, string, string][] = [];
    for (let i = 0; i + 1 < msgs.length; i++) {
        const [q, a] = [msgs[i], msgs[i + 1]];
        const selection = (q.page ? (JSON.parse(q.page) as StoredPage) : null)?.selection;
        if (q.role === "user" && a.role === "assistant" && a.status === "ok") out.push([q.id, open(selection ? `${selectionBlock(selection)}\n\n${q.text}` : q.text), open(a.text)]);
    }
    if (pairs <= 0) return [];
    return out.slice(-pairs).flatMap(([id, q, a]): MessageParam[] => {
        const files = messageBlocks(db, id);
        return [
            { role: "user", content: files.length ? [...files, { type: "text", text: q }] : q },
            { role: "assistant", content: a },
        ];
    });
}
