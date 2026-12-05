import "server-only";

import { kitFor } from "@/server/core/agentTools";
import type { Locale, Session } from "@/server/core/auth";
import type { Db } from "@/server/core/db";
import { translator, type Translate } from "@/server/core/i18n";
import { readonlyPath } from "@/server/core/readonly";
import type { Settings } from "@/server/core/settings";
import type { STT } from "@/server/core/stt";
import { allOrgs, defaultKeys } from "@/server/modules/base";

import { deps, PERMISSION, QUESTION_MAX } from "../api";
import { answerQuestion } from "../answer";
import type { Emit } from "../loop";
import { ask, AssistantError, type Asked, type AskOptions } from "../service";
import { linkByCode, linkByTelegram, linkOfUser, noteContact, sessionOf, setChat, TELEGRAM_PERMISSION, touchProfile, type TelegramLink } from "./accounts";
import { isModuleAction, moduleAction, reasonReply } from "./actions";
import { pushAlerts } from "./alerts";
import type { Bot, TgCallback, TgUpdate, TgUser } from "./botApi";
import { COLLECT_CMD, VoiceCollector } from "./collect";
import { isBriefRead, markBriefRead, pushDigests } from "./digest";
import { escapeHtml, toTelegram } from "./format";
import { answeredView, applyPick, applyText, finished, newPending, parsePick, questionView, type Pending } from "./questions";
import { askFollowup, isFollowup } from "./followups";
import { errorText, say, STOP, streamReply, type ReplyContext } from "./reply";
import { FIX, hear, saveTruth, VOICE_MAX_S } from "./voice";

export { answerBody, errorText } from "./reply";

export type BotContext = {
    db: Db;
    bot: Bot;
    settings: Settings;
    draftEveryMs?: number;
    typingEveryMs?: number;
    log?: (line: string) => void;
    stt?: STT | null;
};

const NEW = "/new";

const profileOf = (u: TgUser): { username: string | null; name: string | null } => ({ username: u.username ?? null, name: [u.first_name, u.last_name].filter(Boolean).join(" ") || null });
const guestLocale = (u: TgUser): Locale => (u.language_code?.startsWith("ru") ? "ru" : "uz-Cyrl");

type Who = { link: TelegramLink; session: Session; t: Translate };

export class AssistantBot {
    private readonly busy = new Set<number>();
    private readonly pending = new Map<number, Pending>();
    private readonly fixing = new Map<number, { id: string; messageId: number }>();
    private readonly r: ReplyContext;
    private readonly collector: VoiceCollector;
    private readonly c: BotContext;

    constructor(c: BotContext) {
        this.c = c;
        this.r = { bot: c.bot, databasePath: c.settings.databasePath, log: (l) => this.log(l), draftEveryMs: c.draftEveryMs, typingEveryMs: c.typingEveryMs, stops: new Map() };
        this.collector = new VoiceCollector({ bot: c.bot, stt: c.stt ?? null, db: c.db, samplesDir: c.settings.sttSamplesDir, log: (l) => this.log(l) });
    }

    private log(line: string): void {
        (this.c.log ?? console.error)(line);
    }

    private async reply(chatId: number, text: string): Promise<void> {
        await this.c.bot.sendMessage(chatId, text);
    }

    private async who(chat: number, from: TgUser): Promise<Who | null> {
        const link = linkByTelegram(this.c.db, from.id);
        const session = link ? sessionOf(this.c.db, link.userId) : null;
        if (link) touchProfile(this.c.db, from.id, profileOf(from));
        else noteContact(this.c.db, from.id, profileOf(from), "unlinked");
        if (!link || !session) {
            await this.reply(chat, say(translator(guestLocale(from)), "notLinked"));
            return null;
        }
        const t = translator(session.locale);
        if (!session.grants.includes(PERMISSION) || !session.grants.includes(TELEGRAM_PERMISSION)) {
            await this.reply(chat, say(t, "forbidden"));
            return null;
        }
        return { link, session, t };
    }

    async handle(update: TgUpdate): Promise<void> {
        if (update.callback_query) return this.callback(update.callback_query);
        const msg = update.message;
        if (!msg || msg.chat.type !== "private" || !msg.from || msg.from.is_bot) return;
        const { db } = this.c;
        const text = (msg.text ?? "").trim();
        const start = text.match(/^\/start(?:@\w+)?(?:\s+(\S+))?$/);
        if (start) return this.start(msg.chat.id, msg.from, start[1]);
        const w = await this.who(msg.chat.id, msg.from);
        if (!w) return;
        if (msg.voice && this.collector.active(msg.from.id)) return this.collector.voice(msg.chat.id, msg.from.id, msg.voice.file_id, w.t, w.session.locale);
        if (msg.voice) return this.voice(msg.chat.id, msg.from.id, msg.voice, w);
        if (!text) return this.reply(msg.chat.id, say(w.t, "textOnly"));
        return this.text(msg.chat.id, msg.from.id, text, w);
    }

    private async voice(chat: number, tgUser: number, voice: { file_id: string; duration: number }, w: Who): Promise<void> {
        const stt = this.c.stt;
        if (w.link.voiceOff) return this.reply(chat, say(w.t, "voiceOff"));
        if (!stt) return this.reply(chat, say(w.t, "voiceLater"));
        if (voice.duration > VOICE_MAX_S) return this.reply(chat, say(w.t, "voiceTooLong", { max: VOICE_MAX_S / 60 }));
        if (this.busy.has(tgUser)) return this.reply(chat, say(w.t, "busy"));
        void this.c.bot.sendChatAction(chat, "typing").catch(() => {});
        const heard = await hear({ ...this.c, stt, samplesDir: this.c.settings.sttSamplesDir, log: (l) => this.log(l) }, voice.file_id, w.session.locale);
        if ("error" in heard) return this.reply(chat, say(w.t, heard.error === "empty" ? "voiceEmpty" : "voiceFailed"));
        await this.c.bot.sendMessage(chat, `🎤 <i>${escapeHtml(say(w.t, "heard"))}</i> ${escapeHtml(heard.text)}`, true, [[{ text: say(w.t, "fixButton"), data: FIX + heard.id }]]);
        return this.text(chat, tgUser, heard.text.slice(0, QUESTION_MAX), w, true);
    }

    private async text(chat: number, tgUser: number, text: string, w: Who, voice = false): Promise<void> {
        const { db } = this.c;
        if (text === COLLECT_CMD || text.startsWith(`${COLLECT_CMD}@`)) return this.collector.toggle(chat, tgUser, w.t);
        if (/^\/new(@\w+)?$/.test(text)) {
            this.pending.delete(tgUser);
            setChat(db, w.link.userId, null);
            return this.reply(chat, say(w.t, "newChat"));
        }
        if (text.startsWith("/")) return this.reply(chat, say(w.t, "help", { cmd: NEW }));
        if (text.length > QUESTION_MAX) return this.reply(chat, errorText(w.t, "bad_request"));
        if (await reasonReply(this.c, tgUser, text, w)) return;
        const fix = this.fixing.get(tgUser);
        if (fix) {
            this.fixing.delete(tgUser);
            const dir = this.c.settings.sttSamplesDir;
            if (dir) await saveTruth(dir, fix.id, text).catch((exc: unknown) => this.log(`telegram: to'g'ri matn saqlanmadi: ${exc instanceof Error ? exc.message : String(exc)}`));
            await this.c.bot.editMessageText(chat, fix.messageId, `✏️ <i>${escapeHtml(say(w.t, "fixed"))}</i> ${escapeHtml(text)}`, true).catch(() => {});
            this.pending.delete(tgUser);
            if (this.collector.active(tgUser)) return this.collector.afterFix(chat, tgUser, w.t);
        }
        if (this.collector.active(tgUser)) return this.reply(chat, say(w.t, "collectTextHint", { cmd: COLLECT_CMD }));
        if (this.busy.has(tgUser)) return this.reply(chat, say(w.t, "busy"));
        const p = fix ? undefined : this.pending.get(tgUser);
        if (p) {
            const q = p.questions[p.index];
            applyText(p, text);
            await this.c.bot.editMessageText(chat, p.messageId, answeredView(q, p.answers[q.id]), true).catch(() => {});
            return this.nextQuestion(chat, tgUser, w, p);
        }
        await this.exclusive(tgUser, () => this.answer(chat, tgUser, text, w, voice));
    }

    private async start(chat: number, from: TgUser, code: string | undefined): Promise<void> {
        const { db } = this.c;
        const guest = translator(guestLocale(from));
        if (!code) {
            const known = linkByTelegram(db, from.id);
            const s = known && sessionOf(db, known.userId);
            if (!known) noteContact(db, from.id, profileOf(from), "unlinked");
            return this.reply(chat, s ? say(translator(s.locale), "hello", { cmd: NEW }) : say(guest, "notLinked"));
        }
        const userId = linkByCode(db, code, from.id, new Date(), profileOf(from));
        if (userId === null) noteContact(db, from.id, profileOf(from), "bad_code");
        const s = userId === null ? null : sessionOf(db, userId);
        await this.reply(chat, s ? say(translator(s.locale), "linked", { login: s.login, cmd: NEW }) : say(guest, "linkInvalid"));
    }

    private async callback(cb: TgCallback): Promise<void> {
        const { bot } = this.c;
        const chat = cb.message?.chat.id;
        if (cb.data === STOP) {
            const stop = this.r.stops.get(cb.from.id);
            this.log(`telegram: ${cb.from.id} "To'xtatish" ni bosdi${stop ? "" : " (javob allaqachon tugagan)"}`);
            stop?.abort();
            return bot.answerCallbackQuery(cb.id);
        }
        if (cb.data?.startsWith(FIX) && chat !== undefined && cb.message) {
            this.fixing.set(cb.from.id, { id: cb.data.slice(FIX.length), messageId: cb.message.message_id });
            this.r.stops.get(cb.from.id)?.abort();
            await bot.answerCallbackQuery(cb.id).catch(() => {});
            const w = await this.who(chat, cb.from);
            return w ? this.reply(chat, say(w.t, "fixPrompt")) : undefined;
        }
        if (isBriefRead(cb.data)) return markBriefRead(this.c.db, bot, cb);
        if (await isModuleAction(cb.data)) return moduleAction(this.c, cb, chat === undefined ? null : await this.who(chat, cb.from));
        if (isFollowup(cb.data) && chat !== undefined) return askFollowup(bot, cb, chat, async (q) => void (await this.who(chat, cb.from).then((w) => w && this.text(chat, cb.from.id, q, w))));
        if (this.collector.handles(cb.data)) {
            const w = chat === undefined ? null : await this.who(chat, cb.from);
            return w ? this.collector.callback(cb, w.t) : undefined;
        }
        const pick = parsePick(cb.data ?? "");
        const p = this.pending.get(cb.from.id);
        const result = p && pick ? applyPick(p, pick) : null;
        await bot.answerCallbackQuery(cb.id).catch(() => {});
        if (!p || !result || chat === undefined) return;
        const w = await this.who(chat, cb.from);
        if (!w) return;
        if (result === "toggled") {
            const v = questionView(p, w.t);
            return bot.editMessageText(chat, p.messageId, v.html, true, v.keyboard);
        }
        const q = p.questions[p.index - 1];
        await bot.editMessageText(chat, p.messageId, answeredView(q, p.answers[q.id]), true).catch(() => {});
        await this.nextQuestion(chat, cb.from.id, w, p);
    }

    private async nextQuestion(chat: number, tgUser: number, w: Who, p: Pending): Promise<void> {
        if (!finished(p)) {
            const v = questionView(p, w.t);
            p.messageId = await this.c.bot.sendMessage(chat, v.html, true, v.keyboard);
            return;
        }
        this.pending.delete(tgUser);
        await this.exclusive(tgUser, () =>
            this.run(chat, tgUser, w, (emit, signal, ctx) =>
                answerQuestion(this.c.db, { ...ctx, userId: w.link.userId, messageId: p.answerId, answers: p.answers, emit, signal, locale: w.session.locale }),
            ),
        );
    }

    private async exclusive(tgUser: number, work: () => Promise<void>): Promise<void> {
        this.busy.add(tgUser);
        try {
            await work();
        } finally {
            this.busy.delete(tgUser);
        }
    }

    private answer(chat: number, tgUser: number, question: string, w: Who, voice = false, extra: Pick<AskOptions, "shownAs" | "source"> = {}): Promise<void> {
        const { db } = this.c;
        return this.run(chat, tgUser, w, async (emit, signal, ctx) => {
            const orgNames = ctx.orgs === null ? null : allOrgs(db).filter((o) => ctx.orgs!.includes(o.key)).map((o) => o.name);
            const go = (chatId: number | null) =>
                ask(db, { ...ctx, question, locale: w.session.locale, userId: w.link.userId, chatId, orgNames, goods: null, emit, signal, channel: voice ? "telegram_voice" : "telegram", clarify: true, ...extra });
            try {
                return await go(w.link.chatId);
            } catch (exc) {
                if (!(exc instanceof AssistantError && exc.code === "chat_not_found")) throw exc;
                setChat(db, w.link.userId, null);
                return go(null);
            }
        });
    }

    private async run(chat: number, tgUser: number, w: Who, call: (emit: Emit, signal: AbortSignal, ctx: RunContext) => Promise<Asked>): Promise<void> {
        const { db, settings } = this.c;
        const key = deps.apiKey();
        if (!key) return this.reply(chat, errorText(w.t, "llm_no_key"));
        const replied = await streamReply(this.r, chat, tgUser, w.t, async (emit, signal) => {
            const rules = deps.rules();
            const ctx: RunContext = {
                dbPath: readonlyPath(settings.databasePath), rules, kit: kitFor(await deps.modules(), w.session), llm: deps.makeLlm(rules, key),
                orgs: defaultKeys(db), perms: w.session.grants, scope: w.session.scope,
            };
            return call(emit, signal, ctx);
        });
        if (!replied.res) return;
        setChat(db, w.link.userId, replied.res.chatId);
        if (replied.res.status === "waiting_user" && replied.res.questions?.length) {
            const p = newPending(replied.res.messageId, replied.messageId, replied.res.questions);
            this.pending.set(tgUser, p);
            const v = questionView(p, w.t);
            await this.c.bot.editMessageText(chat, replied.messageId, v.html, true, v.keyboard);
        }
    }

    sendDigests(now = new Date()): Promise<void> {
        const comment = (tg: number, question: string, link: TelegramLink, session: Session, shownAs: string) =>
            this.exclusive(tg, () => this.answer(tg, tg, question, { link, session, t: translator(session.locale) }, false, { shownAs, source: "digest" }));
        return pushDigests(this.c.db, this.c.bot, { busy: (tg) => this.busy.has(tg), comment, log: (l) => this.log(l) }, now);
    }

    sendAlerts(now = new Date()): Promise<void> {
        return pushAlerts(this.c.db, this.c.bot, (l) => this.log(l), now);
    }
}

type RunContext = { dbPath: string; rules: ReturnType<typeof deps.rules>; kit: ReturnType<typeof kitFor>; llm: ReturnType<typeof deps.makeLlm>; orgs: string[] | null; perms: string[]; scope: string | null };

