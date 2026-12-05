import "server-only";

import type { AgentTool, AgentView, ToolContext } from "@/server/core/registry";

import { PERMISSION } from "./access";
import { cashOutlook } from "./aiTools";
import { loadRules } from "./jobs";
import { overdueFrom, type FinanceRules } from "./rules";

const ORG = { organizatsiya: "legal entity name" };
const LATEST = "Daily snapshots: for 'now' use only the latest sana (MAX(sana)); older days are history.";

function ageLabels(days: readonly number[]): string[] {
    const lows = [0, ...days.slice(0, -1).map((d) => d + 1)];
    return [...days.map((hi, i) => `${lows[i]}–${hi} days`), `more than ${days[days.length - 1]} days`];
}

function debtColumns(rules: FinanceRules, partner: "mijoz" | "yetkazuvchi", who: string): Record<string, string> {
    return {
        sana: "snapshot date",
        [`${partner}_key`]: `${who} key` + (partner === "mijoz" ? " (customer link)" : ""),
        [partner]: who,
        qarz: "debt left after the prepayment of the same counterparty and legal entity is offset, so'm",
        avans: "prepayment left after the offset, so'm",
        ...Object.fromEntries(ageLabels(rules.ageDays).map((label, i) => [`qarz_yosh_${i + 1}`, `part of qarz that is ${label} old`])),
        ...ORG,
    };
}

function overdue(rules: FinanceRules): string {
    const first = overdueFrom(rules) + 1;
    const parts = Array.from({ length: rules.ageDays.length + 2 - first }, (_, i) => `qarz_yosh_${first + i}`);
    return `Overdue (as on the finance page) = debt older than ${rules.overdueDays} days = ${parts.join(" + ")}. `;
}

export function tools(): AgentTool[] {
    return [
        {
            kind: "tool",
            name: "cash_outlook",
            description:
                "ESTIMATE of cash in N days (default 30): cash now + the average monthly cash flow of the last full months, " +
                "with how many days the cash lasts when the average month loses money. Customer debts (and the overdue " +
                "part) and what we owe suppliers come next to it, not added in. Same cash and debt numbers as the finance " +
                "page. Say in the answer that it is an estimate and on which months it rests.",
            parameters: { type: "object", properties: { days: { anyOf: [{ type: "integer" }, { type: "null" }] } }, required: ["days"], additionalProperties: false },
            run: (ctx: ToolContext, args) => cashOutlook(ctx.db, ctx.orgs, loadRules(), typeof args.days === "number" ? args.days : null),
            permission: PERMISSION,
        },
    ];
}

export function entries(): (AgentTool | AgentView)[] {
    const rules = loadRules();
    const view = (name: string, description: string, columns: Record<string, string>): AgentView => ({ kind: "view", name, description, columns, permission: PERMISSION });
    return [
        ...tools(),
        view("v_finance_cash", "Money in cash desks and bank accounts at the end of a day. " + LATEST, {
            hisob: "cash desk / bank account",
            tur: "naqd (cash) or bank",
            valyuta: "currency",
            summa: "balance in so'm (accounting currency)",
            summa_valyutada: "balance in the account's currency",
            ...ORG,
        }),
        view("v_finance_receivables", "What customers owe us, by age of the debt. " + overdue(rules) + LATEST, debtColumns(rules, "mijoz", "customer")),
        view("v_finance_payables", "What we owe suppliers, by age of the debt. " + overdue(rules) + LATEST, debtColumns(rules, "yetkazuvchi", "supplier")),
        view(
            "v_finance_pnl",
            "Profit and loss by month and item, from 1C accounting. Net profit = Sotuv - Tannarx - Rasxod + " +
                "Boshqa daromad - Boshqa rasxod. Discounts given to customers may appear as an expense item. " +
                "The latest month may be still running.",
            {
                oy: "month, first day as 'YYYY-MM-DD'",
                tur_kod: "revenue | cost | expense | other_income | other_expense",
                tur: "the same in Uzbek",
                modda: "item (account) name",
                summa: "amount in so'm, positive in the item's own direction",
                ...ORG,
            },
        ),
        view("v_finance_cashflow", "Money in and out by month and cash-flow item.", {
            oy: "month, first day as 'YYYY-MM-DD'",
            modda: "cash-flow item",
            kirim: "money in, so'm",
            chiqim: "money out, so'm",
            ...ORG,
        }),
        view("v_finance_purchases", "What was bought from suppliers, by month and product (returns subtracted).", {
            oy: "month, first day as 'YYYY-MM-DD'",
            kod: "product code (product link)",
            miqdor: "quantity bought",
            summa: "amount paid, so'm",
            ...ORG,
        }),
    ];
}
