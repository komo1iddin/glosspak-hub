import "server-only";

import { CODE_SKILLS } from "./access";
import { chatDocumentsDir, DOCUMENTS_URL, saveGenerated } from "./documents";
import type { CodeRun } from "./loop";

export const CODE_NOTE =
    "Code execution is on for this question: you have a sandbox with the Excel, Word, PowerPoint and PDF skills. " +
    "The sandbox has no hub data and no network: put hub numbers into it only from sql_query results. " +
    "Files you save there are attached below your answer as download links automatically: name them clearly, " +
    "refer to them by name and do not write links to them. For a plain table export make_excel is enough.";

export function codeRun(on: boolean | undefined, dbPath: string, chatId: number, prev?: { id: string; expiresAt: string | null } | null, now = new Date()): CodeRun | undefined {
    if (!on) return undefined;
    const docs = { dir: chatDocumentsDir(dbPath, chatId), url: `${DOCUMENTS_URL}/${chatId}` };
    const alive = prev && (!prev.expiresAt || Date.parse(prev.expiresAt) > now.getTime() + 60_000);
    return { skills: CODE_SKILLS, save: (f) => saveGenerated(docs, f.name, f.bytes), container: alive ? prev.id : null };
}
