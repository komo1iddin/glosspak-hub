import "server-only";

import { moneyShort, signedPercent } from "@/server/core/format";
import { translator } from "@/server/core/i18n";
import { slope } from "@/server/core/metrics/insights";
import type { DigestContext } from "@/server/core/registry";

import { weeklySales } from "./queries";

const SPAN = 4;
const FLAT = 0.02;

type Direction = "up" | "down" | "flat";

function direction(ys: number[]): Direction {
    const level = Math.abs(ys.reduce((a, y) => a + y, 0) / ys.length);
    const s = slope(ys) ?? 0;
    return !level || Math.abs(s) / level < FLAT ? "flat" : s > 0 ? "up" : "down";
}

export function digest(ctx: DigestContext): string[] {
    const weeks = weeklySales(ctx.db, { before: ctx.asOf, weeks: SPAN * 2, orgs: ctx.orgs });
    const ys = weeks.map((w) => w.amount);
    if (ys.every((y) => y === 0)) return [];
    const before = ys.slice(0, SPAN);
    const recent = ys.slice(SPAN);
    const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);
    const t = translator(ctx.locale);
    const k = (key: string, v: Record<string, string> = {}) => t(`modules.documents.digest.${key}`, v);
    const prev = sum(before);
    const now = sum(recent);
    const a = direction(before);
    const b = direction(recent);
    return [
        k("weeks", { sum: moneyShort(now, ctx.locale), change: prev ? signedPercent((now - prev) / Math.abs(prev)) : "-" }) + (a !== b ? ` ${k("turned", { before: k(`dir.${a}`), recent: k(`dir.${b}`) })}` : ` ${k("same", { dir: k(`dir.${b}`) })}`),
    ];
}
