import "server-only";

import type { Session } from "@/server/core/auth";
import { nowLocal } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { dmy } from "@/server/core/format";
import { translator } from "@/server/core/i18n";
import type { DigestContext, HubEvent, ModuleManifest } from "@/server/core/registry";
import { exec, rows } from "@/server/core/sql";
import { loadSchedule } from "@/server/core/jobs/schedule";
import { staleHours } from "@/server/core/settings";
import { syncLogRows } from "@/server/core/syncLog";
import { freshness } from "@/server/core/system";
import { latestReconciliation } from "@/server/core/reconcile";
import { defaultKeys } from "@/server/modules/base";

import { deps, PERMISSION } from "../api";
import { sessionOf, TELEGRAM_PERMISSION } from "./accounts";
import type { Bot } from "./botApi";
import { escapeHtml, toTelegram } from "./format";

export const SYNC_FAILED = "sync_failed";
export const ALERT_LINES = 10;
const ERROR_SHOWN = 160;

export function availableKinds(modules: readonly ModuleManifest[], perms: ReadonlySet<string>): string[] {
    const kinds = modules.flatMap((m) => m.events?.kinds ?? []).filter((k) => !k.permission || perms.has(k.permission)).map((k) => k.kind);
    return [...kinds, SYNC_FAILED];
}

export function alertKindsOf(db: Db, userId: number): string[] {
    const raw = rows<{ k: string | null }>(db, "SELECT alert_kinds AS k FROM assistant_telegram WHERE user_id = :u", { u: userId })[0]?.k;
    try {
        const v: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
        return [];
    }
}

function syncEvent(db: Db, locale: Session["locale"], now: Date): HubEvent[] {
    const last = syncLogRows(db, 1)[0];
    if (last && last.status !== "error") {
        const f = freshness(db, staleHours(), now, loadSchedule());
        if (!f.stale) return [];
        const when = f.last_sync ? `${dmy(f.last_sync)} ${f.last_sync.slice(11, 16)}` : "-";
        return [{ kind: SYNC_FAILED, key: `sync_stale:${f.last_sync ?? "never"}`, text: translator(locale)("modules.assistant.telegram.alerts.sync_stale", { when }) }];
    }
    if (!last) return [];
    const at = last.finishedAt ?? last.startedAt ?? "";
    const error = last.error.length > ERROR_SHOWN ? `${last.error.slice(0, ERROR_SHOWN - 1)}…` : last.error;
    const text = translator(locale)("modules.assistant.telegram.alerts.sync_failed", { at: `${dmy(at)} ${at.slice(11, 16)}`, error: error || "-" });
    return [{ kind: SYNC_FAILED, key: `${SYNC_FAILED}:${last.id}`, text }];
}

function reconcileEvent(db: Db, locale: Session["locale"]): HubEvent[] {
    const r = latestReconciliation(db);
    if (!r || r.ok) return [];
    const bad = r.rows.filter((x) => !x.ok).map((x) => `${x.control} ${x.period}`).join(", ");
    return [{ kind: SYNC_FAILED, key: `reconcile:${r.runAt}`, text: translator(locale)("modules.assistant.telegram.alerts.reconcile_mismatch", { at: `${dmy(r.runAt)} ${r.runAt.slice(11, 16)}`, list: bad }) }];
}

export function currentEvents(db: Db, modules: readonly ModuleManifest[], session: Session, now = new Date()): HubEvent[] {
    if (session.scope !== null) return [];
    const ctx: DigestContext = { db, asOf: nowLocal(now).slice(0, 10), locale: session.locale, orgs: defaultKeys(db), perms: new Set(session.grants) };
    const out: HubEvent[] = [];
    for (const m of modules) {
        if (!m.events) continue;
        try {
            out.push(...m.events.list(ctx));
        } catch (exc) {
            console.error(`telegram: ${m.name} hodisalari o'qilmadi: ${exc instanceof Error ? exc.message : String(exc)}`);
        }
    }
    return [...out, ...syncEvent(db, session.locale, now), ...reconcileEvent(db, session.locale)];
}

function knownKeys(db: Db, userId: number): Set<string> {
    return new Set(rows<{ k: string }>(db, "SELECT event_key AS k FROM assistant_telegram_alerts WHERE user_id = :u", { u: userId }).map((r) => r.k));
}

function remember(db: Db, userId: number, keys: Iterable<string>, now: Date): void {
    for (const k of keys) exec(db, "INSERT OR IGNORE INTO assistant_telegram_alerts (user_id, event_key, seen_at) VALUES (:u, :k, :n)", { u: userId, k, n: nowLocal(now) });
}

export function setAlertKinds(db: Db, userId: number, kinds: string[], events: readonly HubEvent[], now = new Date()): void {
    const before = new Set(alertKindsOf(db, userId));
    const added = new Set(kinds.filter((k) => !before.has(k)));
    remember(db, userId, events.filter((e) => added.has(e.kind)).map((e) => e.key), now);
    exec(db, "UPDATE assistant_telegram SET alert_kinds = :k WHERE user_id = :u", { k: JSON.stringify([...new Set(kinds)]), u: userId });
}

export function pendingEvents(db: Db, userId: number, events: readonly HubEvent[]): HubEvent[] {
    const kinds = new Set(alertKindsOf(db, userId));
    const active = new Set(events.map((e) => e.key));
    const known = knownKeys(db, userId);
    for (const k of known) if (!active.has(k)) exec(db, "DELETE FROM assistant_telegram_alerts WHERE user_id = :u AND event_key = :k", { u: userId, k });
    return events.filter((e) => kinds.has(e.kind) && !known.has(e.key));
}

export function markSent(db: Db, userId: number, events: readonly HubEvent[], now = new Date()): void {
    remember(db, userId, events.map((e) => e.key), now);
}

export function alertReceivers(db: Db): { userId: number; tgUserId: number }[] {
    return rows<{ user_id: number; tg_user_id: number }>(
        db,
        "SELECT user_id, tg_user_id FROM assistant_telegram WHERE tg_user_id IS NOT NULL AND alert_kinds IS NOT NULL AND alert_kinds <> '[]'",
    ).map((r) => ({ userId: r.user_id, tgUserId: r.tg_user_id }));
}

export function alertText(events: readonly HubEvent[], locale: Session["locale"]): string {
    const t = translator(locale);
    const shown = events.slice(0, ALERT_LINES).map((e) => `- ${e.text}`);
    const more = events.length - shown.length;
    return [`**${t("modules.assistant.telegram.alerts.title")}**`, [...shown, ...(more > 0 ? [t("modules.assistant.telegram.alerts.more", { count: more })] : [])].join("\n")].join("\n\n");
}

export async function pushAlerts(db: Db, bot: Bot, log: (line: string) => void, now = new Date()): Promise<void> {
    const modules = await deps.modules();
    for (const r of alertReceivers(db)) {
        const session = sessionOf(db, r.userId);
        if (!session || !session.grants.includes(PERMISSION) || !session.grants.includes(TELEGRAM_PERMISSION)) continue;
        try {
            const fresh = pendingEvents(db, r.userId, currentEvents(db, modules, session, now));
            if (!fresh.length) continue;
            const plain = fresh.filter((e) => !e.actions?.length);
            if (plain.length) for (const html of toTelegram(alertText(plain, session.locale))) await bot.sendMessage(r.tgUserId, html, true);
            for (const e of fresh) if (e.actions?.length) await bot.sendMessage(r.tgUserId, escapeHtml(e.text), true, [e.actions.map((x) => ({ text: x.text, data: x.data }))]);
            markSent(db, r.userId, fresh, now);
        } catch (exc) {
            log(`telegram: ${session.login} uchun ogohlantirish yuborilmadi: ${exc instanceof Error ? exc.message : String(exc)}`);
        }
    }
}

