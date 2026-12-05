import "server-only";

import type { Db } from "@/server/core/db";
import type { AgentDef, AgentFinding, AgentOutcome } from "@/server/core/registry";
import { rows } from "@/server/core/sql";

import { USERS_ADMIN } from "./users";

export const DATA_QUALITY_AGENT = "data_quality";
const TOP = 5;

export function nameKey(name: string): string {
    const cyr: Record<string, string> = {
        а: "a", б: "b", в: "v", г: "g", ғ: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", қ: "k", л: "l", м: "m", н: "n", о: "o", п: "p",
        р: "r", с: "s", т: "t", у: "u", ў: "u", ф: "f", х: "h", ҳ: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ь: "", ы: "i", э: "e", ю: "yu", я: "ya",
    };
    const latin = [...name.toLowerCase()].map((ch) => cyr[ch] ?? ch).join("");
    const words = latin
        .replace(/[ʻʼ'`‘’]/g, "")
        .replace(/kh|x/g, "h")
        .replace(/q/g, "k")
        .replace(/dj/g, "j")
        .replace(/([a-z])\1+/g, "$1")
        .split(/[^a-z]+/)
        .filter(Boolean)
        .sort();
    return words.join(" ");
}

export function duplicateNames(names: readonly string[]): string[][] {
    const groups = new Map<string, Set<string>>();
    for (const n of names) {
        const k = nameKey(n);
        if (!k) continue;
        groups.set(k, (groups.get(k) ?? new Set()).add(n.trim()));
    }
    return [...groups.values()].filter((g) => g.size > 1).map((g) => [...g].sort());
}

export function dataQualityFindings(db: Db, asOf: string): { input: Record<string, unknown>; findings: AgentFinding[] } {
    const findings: AgentFinding[] = [];
    const negative = rows<{ name: string; qty: number }>(
        db,
        `SELECT p.name, SUM(s.qty) AS qty FROM stock_snapshots s JOIN products p ON p.key = s.product_key
          WHERE s.as_of = (SELECT MAX(as_of) FROM stock_snapshots) GROUP BY p.key HAVING SUM(s.qty) < 0 ORDER BY qty`,
    );
    if (negative.length) findings.push({ code: "negative_stock", ref: "negative_stock", data: { count: negative.length, names: negative.slice(0, TOP).map((r) => r.name) } });
    const noCategory = rows<{ name: string }>(db, "SELECT name FROM products WHERE TRIM(category) = '' ORDER BY name");
    if (noCategory.length) findings.push({ code: "no_category", ref: "no_category", data: { count: noCategory.length, names: noCategory.slice(0, TOP).map((r) => r.name) } });
    const noManager = rows<{ n: number }>(db, "SELECT COUNT(*) AS n FROM customers c WHERE c.manager_key = '' OR NOT EXISTS (SELECT 1 FROM employees e WHERE e.key = c.manager_key)")[0]?.n ?? 0;
    if (noManager) findings.push({ code: "no_manager", ref: "no_manager", data: { count: noManager } });
    const dups = duplicateNames(rows<{ name: string }>(db, "SELECT name FROM employees").map((r) => r.name));
    dups.forEach((names, i) => findings.push({ code: "duplicate_employee", ref: `employee-${i + 1}`, data: { names } }));
    const counts: Record<string, number> = {};
    for (const f of findings) counts[f.code] = (counts[f.code] ?? 0) + 1;
    return { input: { asOf, counts }, findings };
}

export function dataQualityAgent(): AgentDef {
    return {
        id: DATA_QUALITY_AGENT,
        title: "Ma'lumot sifati",
        permissions: [USERS_ADMIN],
        brief: { allowLatin: ["C", "C'"] },
        async run(ctx): Promise<AgentOutcome> {
            const r = dataQualityFindings(ctx.db, ctx.asOf);
            return { status: "ok", input: r.input, findings: r.findings };
        },
    };
}
