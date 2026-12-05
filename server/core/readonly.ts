import "server-only";

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { constants as C, DatabaseSync } from "node:sqlite";

import { HubError } from "./errors";

export class QueryError extends HubError {
    constructor(message: string) {
        super(message, "query");
        this.name = "QueryError";
    }
}

export type Cell = string | number | null;

export type QueryResult = { columns: string[]; rows: Cell[][]; truncated: boolean };

export function resultData(r: QueryResult): Record<string, unknown> {
    const out: Record<string, unknown> = { columns: r.columns, rows: r.rows, row_count: r.rows.length };
    if (r.truncated) out.note = `faqat birinchi ${r.rows.length} qator qaytdi; kerak bo'lsa GROUP BY yoki LIMIT bilan qisqartiring`;
    return out;
}

export function readonlyPath(databasePath: string): string {
    if (!databasePath || databasePath === ":memory:") throw new QueryError("AI so'rovlari hozircha faqat SQLite fayl bazasi bilan ishlaydi");
    return databasePath;
}

const STRINGS = /'(?:[^']|'')*'|"(?:[^"]|"")*"/g;
const COMMENTS = /--[^\n]*|\/\*[\s\S]*?\*\//g;

export function checkSql(sqlText: string): string {
    const body = sqlText.replace(COMMENTS, " ").trim().replace(/;+$/, "").trim();
    const bare = body.replace(STRINGS, "''");
    if (!body) throw new QueryError("so'rov bo'sh");
    if (bare.includes(";")) throw new QueryError("faqat bitta SQL so'rov bajariladi (';' bilan ikkinchisi mumkin emas)");
    if (!/^\s*(select|with)\b/i.test(bare)) throw new QueryError("faqat SELECT (yoki WITH ... SELECT) so'rovi bajariladi");
    return body;
}

const ALLOWED = new Set([C.SQLITE_SELECT, C.SQLITE_READ, C.SQLITE_FUNCTION, C.SQLITE_RECURSIVE]);

export function authorize(action: number, arg1: string | null): number {
    if (!ALLOWED.has(action)) return C.SQLITE_DENY;
    if (action === C.SQLITE_READ && /^(sqlite_|pragma_)/.test((arg1 ?? "").toLowerCase())) return C.SQLITE_DENY;
    return C.SQLITE_OK;
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const isDenied = (msg: string) => msg.includes("not authorized") || msg.includes("prohibited");

const CHILD = `
const { DatabaseSync, constants: C } = require("node:sqlite");
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  const { path, sql, maxRows } = JSON.parse(input);
  let out;
  try {
    const db = new DatabaseSync(path, { readOnly: true });
    const ok = new Set([C.SQLITE_SELECT, C.SQLITE_READ, C.SQLITE_FUNCTION, C.SQLITE_RECURSIVE]);
    db.setAuthorizer((a, a1) => !ok.has(a) || (a === C.SQLITE_READ && /^(sqlite_|pragma_)/.test(String(a1 || "").toLowerCase())) ? C.SQLITE_DENY : C.SQLITE_OK);
    process.stdout.write("\\x01");
    const st = db.prepare(sql);
    st.setReturnArrays(true);
    st.setReadBigInts(true);
    const columns = st.columns().map((c) => c.name);
    const rows = [];
    for (const r of st.iterate()) {
      rows.push(r.map((v) => (typeof v === "bigint" ? Number(v) : v instanceof Uint8Array ? "<" + v.length + " bytes>" : v)));
      if (rows.length > maxRows) break;
    }
    out = { columns, rows };
  } catch (e) {
    out = { error: String((e && e.message) || e) };
  }
  process.stdout.write(JSON.stringify(out));
});
`;

type ChildOut = { columns: string[]; rows: Cell[][] } | { error: string };

function runChild(path: string, sqlText: string, maxRows: number, timeoutS: number): Promise<ChildOut | "timeout"> {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ["--no-warnings", "-e", CHILD], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
        let out = "";
        let timer: NodeJS.Timeout | null = null;
        let timedOut = false;
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (d: string) => {
            if (!out && d.startsWith("\x01")) {
                timer = setTimeout(() => {
                    timedOut = true;
                    child.kill();
                }, timeoutS * 1000);
            }
            out += d;
        });
        child.on("error", reject);
        child.on("close", () => {
            if (timer) clearTimeout(timer);
            if (timedOut) return resolve("timeout");
            try {
                resolve(JSON.parse(out.replace(/^\x01/, "")) as ChildOut);
            } catch {
                reject(new Error(`readonly: bola jarayon javobi o'qilmadi: ${out.slice(0, 200)}`));
            }
        });
        child.stdin.end(JSON.stringify({ path, sql: sqlText, maxRows }));
    });
}

export class ReadOnlyDB {
    readonly path: string;
    readonly views: string[];
    readonly maxRows: number;
    readonly timeoutS: number;
    private columns: Map<string, string[]> | null = null;

    constructor(path: string, views: Iterable<string>, maxRows = 200, timeoutS = 5) {
        this.path = path;
        this.views = [...new Set([...views].map((v) => v.toLowerCase()))].sort();
        this.maxRows = maxRows;
        this.timeoutS = timeoutS;
    }

    private denied(): QueryError {
        return new QueryError(`ruxsat yo'q: faqat shu view'larni o'qish mumkin: ${this.views.join(", ")}`);
    }

    private viewColumns(): Map<string, string[]> {
        if (this.columns) return this.columns;
        const db = new DatabaseSync(this.path, { readOnly: true });
        try {
            this.columns = new Map(this.views.map((v) => [v, db.prepare(`PRAGMA table_info(${quote(v)})`).all().map((r) => String(r.name))]));
        } finally {
            db.close();
        }
        return this.columns;
    }

    private checkTables(body: string): void {
        const stub = new DatabaseSync(":memory:");
        try {
            for (const [v, cols] of this.viewColumns()) if (cols.length) stub.exec(`CREATE TABLE ${quote(v)} (${cols.map(quote).join(", ")})`);
            stub.setAuthorizer((action, arg1) => authorize(action, arg1));
            stub.prepare(`EXPLAIN ${body}`);
        } catch (exc) {
            const msg = exc instanceof Error ? exc.message : String(exc);
            if (msg.includes("no such table") || isDenied(msg)) throw this.denied();
            throw new QueryError(`SQL xatosi: ${msg}`);
        } finally {
            stub.close();
        }
    }

    async run(sqlText: string): Promise<QueryResult> {
        const body = checkSql(sqlText);
        if (!existsSync(this.path)) throw new QueryError("hub bazasi topilmadi");
        this.checkTables(body);
        const got = await runChild(this.path, body, this.maxRows, this.timeoutS);
        if (got === "timeout") throw new QueryError(`so'rov ${this.timeoutS} soniyadan uzoq davom etdi: soddaroq so'rov yozing`);
        if ("error" in got) {
            if (isDenied(got.error)) throw this.denied();
            throw new QueryError(`SQL xatosi: ${got.error}`);
        }
        return { columns: got.columns, rows: got.rows.slice(0, this.maxRows), truncated: got.rows.length > this.maxRows };
    }
}
