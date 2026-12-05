import "server-only";

import { addDays, type IsoDate } from "@/server/core/dates";

export function datetimeLiteral(dateTime: string): string {
    return `datetime'${dateTime}'`;
}

export function guidLiteral(key: string): string {
    return `guid'${key}'`;
}

export function dayStart(d: IsoDate): string {
    return `${d}T00:00:00`;
}

export function dayEnd(d: IsoDate): string {
    return `${d}T23:59:59`;
}

function quoteInner(expr: string): string {
    return "'" + expr.replaceAll("'", "''") + "'";
}

export function warehouseCondition(field: string, keys: string[]): string | null {
    return keysCondition({ [field]: keys });
}

export function keysCondition(filters: Record<string, string[]>): string | null {
    const parts: string[] = [];
    for (const [field, keys] of Object.entries(filters)) {
        if (keys.length) {
            const expr = keys.map((k) => `${field} eq ${guidLiteral(k)}`).join(" or ");
            parts.push(keys.length === 1 ? expr : `(${expr})`);
        }
    }
    if (!parts.length) return null;
    if (parts.length === 1 && parts[0].startsWith("(")) parts[0] = parts[0].slice(1, -1);
    return `Condition=${quoteInner(parts.join(" and "))}`;
}

export function virtualTablePath(register: string, table: string, params: (string | null | undefined)[]): string {
    const ps = params.filter((p): p is string => Boolean(p));
    return ps.length ? `${register}/${table}(${ps.join(", ")})` : `${register}/${table}`;
}

export function turnoversPath(
    register: string,
    table: string,
    start: IsoDate,
    end: IsoDate,
    extra?: string | null,
    condition?: string | null,
): string {
    return virtualTablePath(register, table, [
        `StartPeriod=${datetimeLiteral(dayStart(start))}`,
        `EndPeriod=${datetimeLiteral(dayEnd(end))}`,
        condition || "",
        extra || "",
    ]);
}

export function balancePath(
    register: string,
    table: string,
    asOf: IsoDate | null,
    extra?: string | null,
    condition?: string | null,
): string {
    const params: string[] = [];
    if (asOf !== null) params.push(`Period=${datetimeLiteral(dayStart(addDays(asOf, 1)))}`);
    params.push(condition || "", extra || "");
    return virtualTablePath(register, table, params);
}
