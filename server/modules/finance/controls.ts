import "server-only";

import type { ControlCheck } from "@/server/core/registry";
import { one } from "@/server/core/sql";

import { loadRules } from "./jobs";

export const receivablesControl: ControlCheck = async ({ db, source, asOf }) => {
    const recs = await source.receivables(asOf, [...loadRules().ageDays]);
    const latest = one<string>(db, "SELECT MAX(as_of) FROM finance_receivables");
    const overpaid = recs.reduce((a, r) => a + Math.max(-r.debt, 0), 0);
    return [
        {
            control: "receivables",
            period: asOf,
            hub: latest ? (one<number>(db, "SELECT COALESCE(SUM(debt), 0) FROM finance_receivables WHERE as_of = :d", { d: latest }) ?? 0) : 0,
            onec: recs.reduce((a, r) => a + Math.max(r.debt, 0), 0),
            note: [latest && latest !== asOf ? `hub_as_of=${latest}` : "", overpaid ? `overpaid=${Math.round(overpaid)}` : ""].filter(Boolean).join(" "),
        },
    ];
};
