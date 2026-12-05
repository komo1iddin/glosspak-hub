import "server-only";

import { addDays, type IsoDate } from "@/server/core/dates";
import { transaction, type Db } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { pyRound, pySum } from "@/server/core/round";
import { exec, one, orgFilter, rows, type Orgs } from "@/server/core/sql";

import { monthDays } from "./pace";
import { planVsFact, type PlanMonthRow } from "./plan";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export class PlanError extends HubError {
    constructor(reason: "month" | "value", value: unknown) {
        super(reason === "month" ? `Oy noto'g'ri: ${String(value)} (YYYY-MM bo'lishi kerak)` : "Organizatsiya yoki summa noto'g'ri", "bad_plan", { reason });
        this.name = "PlanError";
    }
}

function first(ym: string): IsoDate {
    if (!MONTH.test(ym)) throw new PlanError("month", ym);
    return `${ym}-01`;
}

function pyStr(v: unknown): string {
    if (v === null || v === undefined) return "None";
    if (typeof v === "boolean") return v ? "True" : "False";
    return typeof v === "object" ? JSON.stringify(v) : String(v);
}

const FLOAT = /^[+-]?(\d(_?\d)*(\.(\d(_?\d)*)?)?|\.\d(_?\d)*)([eE][+-]?\d(_?\d)*)?$|^[+-]?(inf|infinity|nan)$/i;

function pyFalsy(v: unknown): boolean {
    if (v === null || v === undefined || v === false || v === 0 || v === "") return true;
    if (Array.isArray(v)) return v.length === 0;
    return typeof v === "object" && Object.keys(v as object).length === 0;
}

function pyFloat(v: unknown): number {
    if (pyFalsy(v)) return 0;
    if (typeof v === "number") return v;
    if (typeof v === "boolean") return 1;
    if (typeof v === "string" && FLOAT.test(v.trim())) {
        const s = v.trim().replaceAll("_", "").toLowerCase().replace(/^([+-]?)inf(inity)?$/, "$1Infinity");
        return s.endsWith("nan") ? NaN : Number(s);
    }
    throw new PlanError("value", v);
}

export type PlanCell = { oy: unknown; org: unknown; summa: unknown; xodim?: unknown };

export function save(db: Db, cells: readonly PlanCell[], user: string): number {
    return transaction(db, () => {
        let n = 0;
        for (const r of cells) {
            const m = first(pyStr(r.oy));
            const org = pyFalsy(r.org) ? "" : pyStr(r.org);
            const emp = pyFalsy(r.xodim) ? "" : pyStr(r.xodim);
            const amount = pyFloat(r.summa);
            if (!org || org.length > 36 || emp.length > 36 || !Number.isFinite(amount) || amount < 0) throw new PlanError("value", r.summa);
            exec(db, "DELETE FROM analytics_sales_plan WHERE month = :m AND org_key = :o AND employee_key = :e", { m, o: org, e: emp });
            if (amount) {
                exec(db, "INSERT INTO analytics_sales_plan (month, org_key, employee_key, amount, updated_by) VALUES (:m, :o, :e, :a, :u)", {
                    m, o: org, e: emp, a: amount, u: user,
                });
                n += 1;
            }
        }
        return n;
    });
}

export function amounts(db: Db, orgs: Orgs, year?: number | null): Record<string, number> {
    const [oc, op] = orgFilter(orgs);
    let cond = oc;
    const params: Record<string, unknown> = { ...op };
    if (year) {
        cond += " AND month >= :a AND month <= :b";
        Object.assign(params, { a: `${year}-01-01`, b: `${year}-12-01` });
    }
    const out: Record<string, number> = {};
    for (const p of rows<{ month: string; amount: number }>(db, `SELECT month, amount FROM analytics_sales_plan WHERE employee_key = ''${cond}`, params)) {
        const k = p.month.slice(0, 7);
        out[k] = (out[k] ?? 0) + p.amount;
    }
    return out;
}

export function monthPlan(db: Db, orgs: Orgs, today: IsoDate): number | null {
    return amounts(db, orgs)[today.slice(0, 7)] ?? null;
}

function facts(db: Db, orgs: Orgs, year: number, today: IsoDate): Record<string, number> {
    const [oc, op] = orgFilter(orgs);
    const out: Record<string, number> = {};
    for (const r of rows<{ oy: string; summa: number | null }>(
        db,
        `SELECT oy, SUM(summa) AS summa FROM v_sales WHERE oy >= :a AND oy <= :b${oc} GROUP BY oy`,
        { a: `${year}-01-01`, b: `${year}-12-01`, ...op },
    )) {
        out[String(r.oy).slice(0, 7)] = Number(r.summa || 0);
    }
    const cur = monthDays(today);
    if (Number(cur[0].slice(0, 4)) === year) {
        const amountsToday = rows<{ amount: number }>(
            db,
            `SELECT amount FROM analytics_daily_sales WHERE day >= :a AND day < :t AND org_key != ''${oc}`,
            { a: cur[0], t: today, ...op },
        ).map((r) => r.amount);
        out[cur[0].slice(0, 7)] = pySum(amountsToday);
    }
    return out;
}

export function orgFacts(db: Db, orgs: Orgs, year: number, today: IsoDate): Record<string, Record<string, number>> {
    const [oc, op] = orgFilter(orgs);
    const out: Record<string, Record<string, number>> = {};
    for (const r of rows<{ oy: string; org_key: string; summa: number | null }>(
        db,
        `SELECT oy, org_key, SUM(summa) AS summa FROM v_sales WHERE oy >= :a AND oy <= :b${oc} GROUP BY oy, org_key`,
        { a: `${year}-01-01`, b: `${year}-12-01`, ...op },
    )) {
        (out[r.org_key] ??= {})[String(r.oy).slice(0, 7)] = Number(r.summa || 0);
    }
    const cur = monthDays(today);
    if (Number(cur[0].slice(0, 4)) === year) {
        const month = cur[0].slice(0, 7);
        for (const org of Object.values(out)) delete org[month];
        const byOrg = new Map<string, number[]>();
        for (const r of rows<{ org_key: string; amount: number }>(
            db,
            `SELECT org_key, amount FROM analytics_daily_sales WHERE day >= :a AND day < :t AND org_key != ''${oc}`,
            { a: cur[0], t: today, ...op },
        )) {
            byOrg.set(r.org_key, [...(byOrg.get(r.org_key) ?? []), r.amount]);
        }
        for (const [org, amounts] of byOrg) (out[org] ??= {})[month] = pySum(amounts);
    }
    return out;
}

export type PlanPage = {
    yil: number;
    canEdit: boolean;
    rows: PlanMonthRow[];
    orgs: { key: string; name: string }[];
    cells: Record<string, Record<string, number>>;
    jami: { reja: number; fakt: number; bajarildiOy: number; bajarilmadiOy: number };
};

export function page(db: Db, orgs: Orgs, year: number, forecast: number | null, today: IsoDate, canEdit: boolean): PlanPage {
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
    const out = planVsFact(months, amounts(db, orgs, year), facts(db, orgs, year, today), today.slice(0, 7), forecast);
    const since = addDays(today, -400);
    const active = new Set(rows<{ org_key: string }>(db, "SELECT DISTINCT org_key FROM v_sales WHERE oy >= :d", { d: since }).map((r) => r.org_key));
    for (const r of rows<{ org_key: string }>(db, "SELECT DISTINCT org_key FROM analytics_daily_sales")) active.add(r.org_key);
    const cells: Record<string, Record<string, number>> = {};
    for (const p of rows<{ org_key: string; month: string; amount: number }>(
        db,
        "SELECT org_key, month, amount FROM analytics_sales_plan WHERE employee_key = '' AND month >= :a AND month <= :b",
        { a: `${year}-01-01`, b: `${year}-12-01` },
    )) {
        (cells[p.org_key] ??= {})[p.month.slice(0, 7)] = p.amount;
    }
    const orgList = rows<{ key: string; name: string }>(db, "SELECT key, name FROM organizations ORDER BY name").filter(
        (o) => active.has(o.key) || Object.hasOwn(cells, o.key),
    );
    const decided = out.filter((r) => r.reja && (r.holat === "bajarildi" || r.holat === "bajarilmadi"));
    return {
        yil: year,
        canEdit,
        rows: out,
        orgs: orgList,
        cells,
        jami: {
            reja: pySum(decided.map((r) => r.reja!)),
            fakt: pySum(decided.map((r) => r.fakt || 0)),
            bajarildiOy: out.filter((r) => r.holat === "bajarildi").length,
            bajarilmadiOy: out.filter((r) => r.holat === "bajarilmadi").length,
        },
    };
}

export type EmployeePlans = {
    employees: { key: string; name: string }[];
    cells: Record<string, Record<string, Record<string, number>>>;
};

export function employeePlans(db: Db, year: number, today: IsoDate, include: readonly string[] = [], exclude: readonly string[] = []): EmployeePlans {
    const cells: EmployeePlans["cells"] = {};
    const planned = new Map<string, string>();
    for (const p of rows<{ org_key: string; employee_key: string; month: string; amount: number; name: string | null }>(
        db,
        `SELECT p.org_key, p.employee_key, p.month, p.amount, e.name AS name FROM analytics_sales_plan p
         LEFT JOIN employees e ON e.key = p.employee_key
         WHERE p.employee_key != '' AND p.month >= :a AND p.month <= :b`,
        { a: `${year}-01-01`, b: `${year}-12-01` },
    )) {
        ((cells[p.org_key] ??= {})[p.employee_key] ??= {})[p.month.slice(0, 7)] = p.amount;
        planned.set(p.employee_key, p.name || p.employee_key);
    }
    const byKey = new Map(planned);
    for (const r of rows<{ key: string; name: string | null }>(
        db,
        "SELECT DISTINCT xodim_key AS key, xodim AS name FROM v_sales WHERE oy >= :d AND xodim_key != ''",
        { d: addDays(today, -400) },
    )) {
        if (!byKey.has(r.key)) byKey.set(r.key, r.name || r.key);
    }
    for (const r of rows<{ key: string; name: string }>(db, "SELECT key, name FROM employees")) {
        if (include.includes(r.key) && !byKey.has(r.key)) byKey.set(r.key, r.name || r.key);
    }
    for (const k of exclude) byKey.delete(k);
    const employees = [...byKey].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name));
    for (const org of Object.values(cells)) for (const k of exclude) delete org[k];
    return { employees, cells };
}

export function roundMillions(x: number): number {
    return pyRound(x, -6);
}

export function seedDemo(db: Db, today: IsoDate): number {
    if (one(db, "SELECT month FROM analytics_sales_plan LIMIT 1") !== null) return 0;
    const cur = monthDays(today)[0];
    const since = `${addDays(cur, -200).slice(0, 8)}01`;
    const sales = rows<{ oy: string; org_key: string; summa: number }>(
        db,
        "SELECT oy, org_key, SUM(summa) AS summa FROM v_sales WHERE oy >= :d GROUP BY oy, org_key",
        { d: since },
    );
    const tilt = [1.05, 0.92, 1.1, 0.97, 1.03, 0.9, 1.08];
    const add = (month: string, org: string, amount: number) =>
        exec(db, "INSERT INTO analytics_sales_plan (month, org_key, employee_key, amount, updated_by) VALUES (:m, :o, '', :a, 'demo')", {
            m: month, o: org, a: amount,
        });
    return transaction(db, () => {
        sales.forEach((r, i) => add(first(String(r.oy).slice(0, 7)), r.org_key, roundMillions(Number(r.summa) * tilt[i % 7])));
        const byOrg = new Map<string, number>();
        for (const r of sales) byOrg.set(r.org_key, Number(r.summa));
        for (const [org, amount] of byOrg) add(cur, org, roundMillions(amount * 1.05));
        return sales.length + byOrg.size;
    });
}
