import "server-only";

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { Db } from "@/server/core/db";
import type { Translate } from "@/server/core/i18n";
import { rows } from "@/server/core/sql";
import type { STT } from "@/server/core/stt";
import { allOrgs } from "@/server/modules/base";

import type { Bot, TgCallback } from "./botApi";
import { escapeHtml } from "./format";
import { say } from "./reply";
import { FIX, hear, saveTruth } from "./voice";

export const COLLECT_CMD = "/ovoz";
export const COLLECT_OK = "vok:";
export const COLLECT_SKIP = "vskip";
export const COLLECT_FREE = "vfree";

const MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentyabr", "oktyabr", "noyabr", "dekabr"];

type Names = { org: string; emp: string; emp2: string; cust: string; month: string; month2: string };

const TEMPLATES: ((n: Names) => string)[] = [
    (n) => `${n.org} bo'yicha ${n.month} oyi sotuvini ko'rsat`,
    (n) => `${n.month} oyida ${n.emp} qancha sotdi`,
    (n) => `${n.cust} ${n.month} oyida qancha xarid qildi`,
    (n) => `${n.org}ning ${n.month} oyi kirim va chiqimlarini hisoblab ber`,
    (n) => `${n.month} va ${n.month2} oylarida yo'qotgan mijozlar ro'yxatini ber`,
    (n) => `${n.cust}ning qarzi qancha`,
    (n) => `${n.emp} bilan ${n.emp2}ning ${n.month} oyi sotuvini solishtirib ber`,
    () => "omborda qaysi tovarlar tugab qoldi",
    (n) => `${n.month} oyi uchun eng ko'p sotilgan o'nta tovarni yubor`,
    (n) => `${n.cust} bilan oxirgi marta qachon savdo qilganmiz`,
    () => "kassada hozir qancha pul bor",
    (n) => `${n.org} bo'yicha ${n.month} oyi foydasini hisoblab bergin`,
];

const title = (s: string) => s.toLowerCase().replace(/(^|[\s(-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());

export function speakableCustomer(name: string): string {
    const paren = name.match(/\(([^)]+)\)/)?.[1]?.trim();
    const base = (paren || name).replace(/["«»']/g, "").replace(/\b(MCHJ|MChJ|XK|OOO|SP|AJ|QK|LLC|YaTT|YATT)\b/gi, "").replace(/\s+/g, " ").trim();
    return title(base);
}

export const speakableEmployee = (name: string): string => title(name.split(/\s+/).slice(0, 2).join(" "));

function pick<T>(list: readonly T[], rnd: () => number): T {
    return list[Math.floor(rnd() * list.length)];
}

export function phrase(db: Db, rnd: () => number = Math.random): string {
    const names = (sql: string) => {
        try {
            return rows<{ name: string | null }>(db, sql).map((r) => (r.name ?? "").trim()).filter(Boolean);
        } catch {
            return [];
        }
    };
    const orgs = allOrgs(db).map((o) => title(o.name)).filter(Boolean);
    const emps = names("SELECT name FROM employees").map(speakableEmployee).filter((n) => n.length > 3);
    const custs = names(
        `SELECT c.name AS name FROM sales_facts s JOIN customers c ON c.key = s.customer_key
         WHERE s.month >= (SELECT date(MAX(month), '-6 months') FROM sales_facts) GROUP BY c.key ORDER BY SUM(s.amount) DESC LIMIT 60`,
    ).map(speakableCustomer).filter((n) => n.length > 2);
    const usable = TEMPLATES.filter((tpl) => {
        const probe = tpl({ org: "\u0001", emp: "\u0002", emp2: "\u0002", cust: "\u0003", month: "", month2: "" });
        return !(probe.includes("\u0001") && !orgs.length) && !(probe.includes("\u0002") && emps.length < 2) && !(probe.includes("\u0003") && !custs.length);
    });
    const emp = emps.length ? pick(emps, rnd) : "";
    const month = pick(MONTHS, rnd);
    return pick(usable, rnd)({
        org: orgs.length ? pick(orgs, rnd) : "",
        emp,
        emp2: pick(emps.filter((e) => e !== emp).concat(emp ? [] : [""]), rnd) ?? "",
        cust: custs.length ? pick(custs, rnd) : "",
        month,
        month2: MONTHS[(MONTHS.indexOf(month) + 1) % 12],
    });
}

export function pairsCount(dir: string): number {
    try {
        return readdirSync(dir).filter((f) => f.endsWith(".truth.txt")).length;
    } catch {
        return 0;
    }
}

export type CollectDeps = { bot: Bot; stt: STT | null; db: Db; samplesDir: string; log: (line: string) => void };

export class VoiceCollector {
    private readonly on = new Map<number, string | null>();
    private readonly c: CollectDeps;

    constructor(c: CollectDeps) {
        this.c = c;
    }

    active(tgUser: number): boolean {
        return this.on.has(tgUser);
    }

    handles(data: string | undefined): boolean {
        return Boolean(data && (data === COLLECT_SKIP || data === COLLECT_FREE || data.startsWith(COLLECT_OK)));
    }

    async toggle(chat: number, tgUser: number, t: Translate): Promise<void> {
        const { bot, samplesDir } = this.c;
        if (this.on.has(tgUser)) {
            this.on.delete(tgUser);
            await bot.sendMessage(chat, say(t, "collectOff", { count: pairsCount(samplesDir), cmd: COLLECT_CMD }));
            return;
        }
        if (!this.c.stt || !samplesDir) {
            await bot.sendMessage(chat, say(t, "collectNeeds"));
            return;
        }
        this.on.set(tgUser, null);
        await bot.sendMessage(chat, say(t, "collectOn", { cmd: COLLECT_CMD, count: pairsCount(samplesDir) }));
        await this.next(chat, tgUser, t);
    }

    async next(chat: number, tgUser: number, t: Translate): Promise<void> {
        const text = phrase(this.c.db);
        this.on.set(tgUser, text);
        await this.c.bot.sendMessage(chat, `<i>${escapeHtml(say(t, "readThis"))}</i>\n\n<b>${escapeHtml(text)}</b>`, true, [
            [{ text: say(t, "skipButton"), data: COLLECT_SKIP }, { text: say(t, "freeButton"), data: COLLECT_FREE }],
        ]);
    }

    async voice(chat: number, tgUser: number, fileId: string, t: Translate, locale: string): Promise<void> {
        const { bot, stt, samplesDir } = this.c;
        if (!stt) return void (await bot.sendMessage(chat, say(t, "collectNeeds")));
        const h = await hear({ ...this.c, stt }, fileId, locale);
        if ("error" in h) return void (await bot.sendMessage(chat, say(t, h.error === "empty" ? "voiceEmpty" : "voiceFailed")));
        const expected = this.on.get(tgUser);
        const heard = `🎤 <i>${escapeHtml(say(t, "heard"))}</i> ${escapeHtml(h.text)}`;
        if (expected) {
            await saveTruth(samplesDir, h.id, expected);
            await bot.sendMessage(chat, `${heard}\n✅ ${escapeHtml(say(t, "savedCount", { count: pairsCount(samplesDir) }))}`, true, [[{ text: say(t, "fixButton"), data: FIX + h.id }]]);
            return this.next(chat, tgUser, t);
        }
        await bot.sendMessage(chat, heard, true, [
            [{ text: say(t, "okButton"), data: COLLECT_OK + h.id }, { text: say(t, "fixButton"), data: FIX + h.id }],
            [{ text: say(t, "skipButton"), data: COLLECT_SKIP }],
        ]);
    }

    async callback(cb: TgCallback, t: Translate): Promise<void> {
        const { bot, samplesDir } = this.c;
        const chat = cb.message?.chat.id;
        await bot.answerCallbackQuery(cb.id).catch(() => {});
        if (chat === undefined || !this.on.has(cb.from.id)) return;
        if (cb.data === COLLECT_SKIP) return this.next(chat, cb.from.id, t);
        if (cb.data === COLLECT_FREE) {
            this.on.set(cb.from.id, null);
            return void (await bot.sendMessage(chat, say(t, "freeHint")));
        }
        const id = (cb.data ?? "").slice(COLLECT_OK.length);
        let heard = "";
        try {
            heard = readFileSync(join(samplesDir, `${id}.txt`), "utf8").split("\n")[1]?.trim() ?? "";
        } catch {
            heard = "";
        }
        if (!heard || !(await saveTruth(samplesDir, id, heard))) return;
        await bot.editMessageText(chat, cb.message!.message_id, `✅ ${escapeHtml(heard)}\n<i>${escapeHtml(say(t, "savedCount", { count: pairsCount(samplesDir) }))}</i>`, true);
        if (this.on.get(cb.from.id) !== null) await this.next(chat, cb.from.id, t);
    }

    async afterFix(chat: number, tgUser: number, t: Translate): Promise<void> {
        await this.c.bot.sendMessage(chat, say(t, "savedCount", { count: pairsCount(this.c.samplesDir) }));
        if (this.on.get(tgUser) !== null) await this.next(chat, tgUser, t);
    }
}
