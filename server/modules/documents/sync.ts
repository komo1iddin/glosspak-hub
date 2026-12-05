import "server-only";

import { DOCUMENT_KINDS, type DocumentRecord, type DocumentVersion, type Source } from "@/server/connectors/protocol";
import { lastMonths, type IsoDate } from "@/server/core/dates";
import { transaction, type Db } from "@/server/core/db";
import { loadModuleConfig } from "@/server/core/settings";
import { exec, rows } from "@/server/core/sql";

export type DocumentsRules = { months: number; refreshMonths: number };

export const DEFAULT_RULES: DocumentsRules = { months: 13, refreshMonths: 3 };

export function loadRules(): DocumentsRules {
    const c = loadModuleConfig("documents") as Record<string, unknown>;
    const int = (v: unknown, d: number) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : d);
    return { months: int(c.months, DEFAULT_RULES.months), refreshMonths: int(c.refresh_months, DEFAULT_RULES.refreshMonths) };
}

export type DocumentsSyncResult = { months: string[]; listed: number; fetched: number; removed: number };

function write(db: Db, d: DocumentRecord): void {
    exec(db, "DELETE FROM documents_lines WHERE doc_key = :k", { k: d.key });
    exec(db, "DELETE FROM documents_headers WHERE key = :k", { k: d.key });
    exec(
        db,
        `INSERT INTO documents_headers (key, kind, entity, number, date, month, org_key, partner_key, employee_key, amount, currency_key, rate, amount_acc, posted, deleted, version)
         VALUES (:key, :kind, :entity, :number, :date, :month, :org, :partner, :employee, :amount, :currency, :rate, :amountAcc, :posted, :deleted, :version)`,
        {
            key: d.key, kind: d.kind, entity: d.entity, number: d.number, date: d.date, month: `${d.date.slice(0, 7)}-01`,
            org: d.orgKey, partner: d.partnerKey, employee: d.employeeKey, amount: d.amount, currency: d.currencyKey, rate: d.rate, amountAcc: d.amount * d.rate,
            posted: d.posted ? 1 : 0, deleted: d.deleted ? 1 : 0, version: d.version,
        },
    );
    for (const l of d.lines) {
        exec(db, "INSERT OR REPLACE INTO documents_lines (doc_key, line_no, product_key, qty, amount) VALUES (:d, :n, :p, :q, :a)", {
            d: d.key, n: l.lineNo, p: l.productKey, q: l.qty, a: l.amount,
        });
    }
}

function remove(db: Db, key: string): void {
    exec(db, "DELETE FROM documents_lines WHERE doc_key = :k", { k: key });
    exec(db, "DELETE FROM documents_headers WHERE key = :k", { k: key });
}

export async function runDocumentsSync(db: Db, source: Source, asOf: IsoDate, rules: DocumentsRules, full = false, signal?: AbortSignal): Promise<DocumentsSyncResult | null> {
    if (!source.documentVersions || !source.documents) return null;
    const months = lastMonths(asOf, rules.months, true);
    const have = new Set(rows<{ month: string }>(db, "SELECT DISTINCT month FROM documents_headers").map((r) => r.month));
    const recent = new Set(months.slice(-rules.refreshMonths).map(([m]) => m));
    const todo = months.filter(([m]) => full || recent.has(m) || !have.has(m));
    const res: DocumentsSyncResult = { months: todo.map(([m]) => m.slice(0, 7)), listed: 0, fetched: 0, removed: 0 };
    for (const [start, end] of todo) {
        for (const kind of DOCUMENT_KINDS) {
            signal?.throwIfAborted();
            const listed = await source.documentVersions(kind, start, end);
            res.listed += listed.length;
            const stored = new Map(rows<{ key: string; version: string }>(db, "SELECT key, version FROM documents_headers WHERE kind = :k AND month = :m", { k: kind, m: start }).map((r) => [r.key, r.version]));
            const changed: DocumentVersion[] = listed.filter((v) => stored.get(v.key) !== v.version);
            const gone = [...stored.keys()].filter((k) => !listed.some((v) => v.key === k));
            const docs = changed.length ? await source.documents(kind, changed) : [];
            signal?.throwIfAborted();
            transaction(db, () => {
                for (const d of docs) write(db, d);
                for (const k of gone) remove(db, k);
            });
            res.fetched += docs.length;
            res.removed += gone.length;
        }
    }
    const oldest = months[0][0];
    const stale = rows<{ key: string }>(db, "SELECT key FROM documents_headers WHERE month < :m", { m: oldest });
    transaction(db, () => {
        for (const r of stale) remove(db, r.key);
    });
    res.removed += stale.length;
    return res;
}
