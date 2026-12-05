import "server-only";

import { addDays, nowLocal, today } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { loadModuleConfig } from "@/server/core/settings";
import { exec, one, rows } from "@/server/core/sql";

export type CollectionRules = {
    waitWorkingDays: number;
    minOverdue: number;
    keyShare: number;
    keyCustomers: readonly string[];
    exclude: readonly string[];
    language: "ru" | "uz-Cyrl";
};

export const COLLECTION_DEFAULTS: CollectionRules = Object.freeze({
    waitWorkingDays: 3,
    minOverdue: 1_000_000,
    keyShare: 0.5,
    keyCustomers: [],
    exclude: [],
    language: "ru",
});

const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : []);
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);

export function parseCollections(raw: unknown): CollectionRules {
    const c = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const r: CollectionRules = {
        waitWorkingDays: Math.trunc(num(c.wait_working_days, COLLECTION_DEFAULTS.waitWorkingDays)),
        minOverdue: num(c.min_overdue, COLLECTION_DEFAULTS.minOverdue),
        keyShare: num(c.key_share, COLLECTION_DEFAULTS.keyShare),
        keyCustomers: list(c.key_customers),
        exclude: list(c.exclude),
        language: c.language === "uz-Cyrl" ? "uz-Cyrl" : "ru",
    };
    if (r.waitWorkingDays < 0) throw new Error("finance.yaml: collections.wait_working_days >= 0 bo'lishi kerak");
    if (!(r.keyShare >= 0 && r.keyShare <= 1)) throw new Error("finance.yaml: collections.key_share 0 va 1 orasida bo'lishi kerak");
    return r;
}

export const loadCollections = (): CollectionRules => parseCollections(loadModuleConfig("finance").collections);

export type PromiseStatus = "open" | "kept" | "broken" | "cancelled";
export type PayPromise = { id: number; promisedOn: string; amount: number | null; note: string; createdBy: string; createdAt: string; paid: number; status: PromiseStatus };

function paidBetween(db: Db, customerKey: string, from: string, to: string): number {
    try {
        return (
            one<number>(
                db,
                `SELECT COALESCE(SUM(COALESCE(amount_acc, amount)), 0) FROM documents_headers
                 WHERE kind = 'customer_payment' AND posted = 1 AND deleted = 0 AND partner_key = :k AND substr(date, 1, 10) BETWEEN :f AND :t`,
                { k: customerKey, f: from, t: to },
            ) ?? 0
        );
    } catch {
        return 0;
    }
}

export function promises(db: Db, customerKey: string, asOf: string = today()): PayPromise[] {
    type R = { id: number; promisedOn: string; amount: number | null; note: string; createdBy: string; createdAt: string; cancelledAt: string | null };
    return rows<R>(
        db,
        `SELECT id, promised_on AS promisedOn, amount, note, created_by AS createdBy, created_at AS createdAt, cancelled_at AS cancelledAt
         FROM finance_promises WHERE customer_key = :k ORDER BY promised_on DESC, id DESC LIMIT 20`,
        { k: customerKey },
    ).map((p) => {
        const paid = paidBetween(db, customerKey, p.createdAt.slice(0, 10), p.promisedOn);
        const kept = p.amount === null ? paid > 0 : paid >= p.amount - 0.5;
        const status: PromiseStatus = p.cancelledAt ? "cancelled" : kept ? "kept" : asOf > p.promisedOn ? "broken" : "open";
        const { cancelledAt: _c, ...rest } = p;
        return { ...rest, paid, status };
    });
}

export function addPromise(db: Db, p: { customerKey: string; promisedOn: string; amount: number | null; note: string; user: string }): number {
    if (p.promisedOn < today()) throw new HubError("va'da sanasi o'tgan", "promise_past");
    if (p.promisedOn > addDays(today(), 120)) throw new HubError("va'da sanasi juda uzoq", "promise_far");
    if (p.amount !== null && !(p.amount > 0)) throw new HubError("summa musbat bo'lishi kerak", "promise_amount");
    return Number(
        exec(db, "INSERT INTO finance_promises (customer_key, promised_on, amount, note, created_by) VALUES (:k, :d, :a, :n, :u)", {
            k: p.customerKey, d: p.promisedOn, a: p.amount, n: p.note.slice(0, 255), u: p.user.slice(0, 64),
        }).lastInsertRowid,
    );
}

export function cancelPromise(db: Db, customerKey: string, id: number): void {
    exec(db, "UPDATE finance_promises SET cancelled_at = :n WHERE id = :id AND customer_key = :k AND cancelled_at IS NULL", { n: nowLocal(), id, k: customerKey });
}

export const FLAGS = ["dispute", "negotiation"] as const;
export type Flag = (typeof FLAGS)[number];
export type CustomerFlag = { flag: Flag; until: string | null; note: string; setBy: string; setAt: string };

export function activeFlag(db: Db, customerKey: string, asOf: string = today()): CustomerFlag | null {
    const f = rows<CustomerFlag>(db, "SELECT flag, until, note, set_by AS setBy, set_at AS setAt FROM finance_customer_flags WHERE customer_key = :k", { k: customerKey })[0];
    return f && (f.until === null || f.until >= asOf) ? f : null;
}

export function setFlag(db: Db, f: { customerKey: string; flag: Flag | null; until: string | null; note: string; user: string }): void {
    if (f.flag === null) return void exec(db, "DELETE FROM finance_customer_flags WHERE customer_key = :k", { k: f.customerKey });
    exec(
        db,
        `INSERT INTO finance_customer_flags (customer_key, flag, until, note, set_by, set_at) VALUES (:k, :f, :u, :n, :b, :t)
         ON CONFLICT(customer_key) DO UPDATE SET flag = :f, until = :u, note = :n, set_by = :b, set_at = :t`,
        { k: f.customerKey, f: f.flag, u: f.until, n: f.note.slice(0, 255), b: f.user.slice(0, 64), t: nowLocal() },
    );
}

export function creditLimit(db: Db, customerKey: string): number | null {
    return one<number>(db, "SELECT limit_amount FROM finance_credit_limits WHERE customer_key = :k", { k: customerKey });
}

export function setLimit(db: Db, l: { customerKey: string; amount: number | null; user: string }): void {
    if (l.amount === null) return void exec(db, "DELETE FROM finance_credit_limits WHERE customer_key = :k", { k: l.customerKey });
    if (!(l.amount > 0)) throw new HubError("limit musbat bo'lishi kerak", "limit_amount");
    exec(
        db,
        `INSERT INTO finance_credit_limits (customer_key, limit_amount, set_by, set_at) VALUES (:k, :a, :b, :t)
         ON CONFLICT(customer_key) DO UPDATE SET limit_amount = :a, set_by = :b, set_at = :t`,
        { k: l.customerKey, a: l.amount, b: l.user.slice(0, 64), t: nowLocal() },
    );
}

export function excludedKeys(db: Db, rules: CollectionRules): Set<string> {
    if (!rules.exclude.length) return new Set();
    return new Set(rows<{ key: string }>(db, "SELECT key FROM customers WHERE name IN :n", { n: [...rules.exclude] }).map((r) => r.key));
}

export function keyCustomers(db: Db, rules: CollectionRules): Set<string> {
    const skip = excludedKeys(db, rules);
    const sales = rows<{ k: string; s: number }>(
        db,
        "SELECT customer_key AS k, SUM(amount) AS s FROM sales_facts WHERE month >= (SELECT date(MAX(month), '-11 months') FROM sales_facts) GROUP BY 1 HAVING s > 0 ORDER BY s DESC",
    ).filter((r) => !skip.has(r.k));
    const total = sales.reduce((a, r) => a + r.s, 0);
    const out = new Set<string>();
    let cum = 0;
    for (const r of sales) {
        if (total > 0 && cum / total >= rules.keyShare) break;
        out.add(r.k);
        cum += r.s;
    }
    if (rules.keyCustomers.length) {
        for (const r of rows<{ key: string }>(db, "SELECT key FROM customers WHERE name IN :n OR key IN :n", { n: [...rules.keyCustomers] })) out.add(r.key);
    }
    return out;
}

export function customerCollections(db: Db, customerKey: string, rules: CollectionRules = loadCollections()) {
    return {
        promises: promises(db, customerKey),
        flag: activeFlag(db, customerKey),
        limit: creditLimit(db, customerKey),
        key: keyCustomers(db, rules).has(customerKey),
        excluded: excludedKeys(db, rules).has(customerKey),
    };
}
export type CustomerCollections = ReturnType<typeof customerCollections>;
