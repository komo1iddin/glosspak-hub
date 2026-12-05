import { z } from "zod";

export const AGE_PARTS = 4;

export const EXPENSE_GROUPS = ["staff", "selling", "logistics", "admin", "production", "taxes", "depreciation"] as const;
export type ExpenseGroup = (typeof EXPENSE_GROUPS)[number];

export interface FinanceRules {
    ageDays: readonly number[];
    overdueDays: number;
    topN: number;
    pnlMonths: number;
    pnlRefreshMonths: number;
    digest: boolean;
    alertOverdueMin: number;
    outlookMonths: number;
    expenseGroups: Readonly<Record<string, ExpenseGroup>>;
}

const DEFAULTS: FinanceRules = {
    ageDays: [30, 60, 90],
    overdueDays: 30,
    topN: 10,
    pnlMonths: 24,
    pnlRefreshMonths: 2,
    digest: true,
    alertOverdueMin: 50_000_000,
    outlookMonths: 3,
    expenseGroups: {},
};

export function financeRules(kw: Partial<FinanceRules> = {}): FinanceRules {
    const r: FinanceRules = Object.freeze({ ...DEFAULTS, ...kw, ageDays: Object.freeze([...(kw.ageDays ?? DEFAULTS.ageDays)]) });
    const days = r.ageDays;
    const sortedUnique = [...new Set(days)].sort((a, b) => a - b);
    const ascending = days.length === sortedUnique.length && days.every((d, i) => d === sortedUnique[i]);
    if (days.length !== AGE_PARTS - 1 || !ascending || days[0] <= 0) {
        throw new Error(
            `finance.yaml: receivables.age_days - o'sib boruvchi ${AGE_PARTS - 1} ta musbat son bo'lishi kerak`,
        );
    }
    if (!days.includes(r.overdueDays)) {
        throw new Error(
            `finance.yaml: receivables.overdue_days age_days dagi qiymatlardan biri bo'lishi kerak: [${days.join(", ")}]`,
        );
    }
    return r;
}

export const FINANCE_DEFAULTS: FinanceRules = financeRules();

export function expenseGroupOf(rules: FinanceRules, account: string | null): ExpenseGroup | null {
    return account ? (rules.expenseGroups[account.trim().toLowerCase()] ?? null) : null;
}

function expenseGroupMap(raw: Record<string, string[]> | undefined): Record<string, ExpenseGroup> {
    const out: Record<string, ExpenseGroup> = {};
    for (const [group, accounts] of Object.entries(raw ?? {})) {
        if (!(EXPENSE_GROUPS as readonly string[]).includes(group)) throw new Error(`finance.yaml: expense_groups.${group} - noma'lum guruh (${EXPENSE_GROUPS.join(", ")})`);
        for (const a of accounts) {
            const key = a.trim().toLowerCase();
            if (out[key] && out[key] !== group) throw new Error(`finance.yaml: expense_groups - "${a}" ikki guruhda: ${out[key]}, ${group}`);
            out[key] = group as ExpenseGroup;
        }
    }
    return out;
}

export function overdueFrom(rules: FinanceRules): number {
    return rules.ageDays.indexOf(rules.overdueDays) + 1;
}

const int = z.coerce.number().pipe(z.number().finite()).transform(Math.trunc);
const section = <T extends z.ZodRawShape>(shape: T) => z.preprocess((v) => v ?? {}, z.object(shape).partial());

export const financeYamlSchema = z.preprocess(
    (v) => v ?? {},
    z.object({
        receivables: section({ age_days: z.array(int), overdue_days: int, top_n: int }),
        pnl: section({ months: int, refresh_months: int }),
        digest: z.boolean().optional(),
        alerts: section({ overdue_min: int }),
        outlook: section({ months: int }),
        expense_groups: z.preprocess((v) => v ?? undefined, z.record(z.string(), z.array(z.string())).optional()),
    }),
);

export function parseFinanceRules(raw: unknown): FinanceRules {
    const y = financeYamlSchema.parse(raw);
    const d = DEFAULTS;
    return financeRules({
        ageDays: y.receivables.age_days ?? d.ageDays,
        overdueDays: y.receivables.overdue_days ?? d.overdueDays,
        topN: y.receivables.top_n ?? d.topN,
        pnlMonths: y.pnl.months ?? d.pnlMonths,
        pnlRefreshMonths: y.pnl.refresh_months ?? d.pnlRefreshMonths,
        digest: y.digest ?? d.digest,
        alertOverdueMin: y.alerts.overdue_min ?? d.alertOverdueMin,
        outlookMonths: y.outlook.months ?? d.outlookMonths,
        expenseGroups: expenseGroupMap(y.expense_groups),
    });
}
