import "server-only";

import { initDb, openDb } from "@/server/core/db";
import { translator } from "@/server/core/i18n";
import type { Settings } from "@/server/core/settings";
import { WhisperServerSTT } from "@/server/core/stt";

import { deps } from "../api";
import { AssistantBot } from "./bot";
import { BotApi, TelegramError, type Bot } from "./botApi";
import { botBeat, botStarted, botStopped } from "./status";

const POLL_S = 30;
const ALERTS_EVERY_MS = 5 * 60_000;
const RETRY_MS = 5_000;

const sleep = (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
    });

async function setCommands(bot: Bot): Promise<void> {
    for (const [locale, lang] of [["uz-Cyrl", undefined], ["ru", "ru"]] as const) {
        const t = translator(locale);
        await bot.setMyCommands(
            [
                { command: "new", description: t("modules.assistant.telegram.commands.new") },
                { command: "help", description: t("modules.assistant.telegram.commands.help") },
                { command: "ovoz", description: t("modules.assistant.telegram.commands.ovoz") },
            ],
            lang,
        );
    }
}

export async function runTelegram(settings: Settings, opts: { signal?: AbortSignal; bot?: Bot; out?: (s: string) => void } = {}): Promise<void> {
    const out = opts.out ?? console.log;
    const bot = opts.bot ?? new BotApi(settings.telegramAssistantToken);
    const modules = await deps.modules();
    await initDb(settings.databasePath, modules);
    const db = openDb(settings.databasePath);
    const me = await bot.getMe();
    await setCommands(bot);
    botStarted(db, me.username ?? String(me.id));
    if (!deps.apiKey()) out("Diqqat: ANTHROPIC_API_KEY yo'q, bot savollarga xato matni bilan javob beradi.");
    out(`Telegram bot @${me.username ?? me.id} ishlayapti (to'xtatish: Ctrl+C)`);
    const stt = settings.sttUrl ? new WhisperServerSTT(settings.sttUrl) : null;
    out(stt ? `Ovozli xabarlar: ${settings.sttUrl}` : "Ovozli xabarlar o'chiq (STT_URL yo'q)");
    const handler = new AssistantBot({ db, bot, settings, stt, log: (l) => console.error(l) });
    let offset = 0;
    let digesting = false;
    let alertsAt = 0;
    while (!opts.signal?.aborted) {
        let updates;
        try {
            updates = await bot.getUpdates(offset, POLL_S, opts.signal);
        } catch (exc) {
            if (opts.signal?.aborted) break;
            const hint = exc instanceof TelegramError && exc.status === 409 ? " (bot boshqa joyda ham ishga tushirilganmi?)" : "";
            console.error(`telegram: yangilanish olinmadi${hint}: ${exc instanceof Error ? exc.message : String(exc)}`);
            await sleep(RETRY_MS, opts.signal);
            continue;
        }
        botBeat(db, updates.some((u) => u.message));
        if (!digesting) {
            digesting = true;
            void handler.sendDigests().catch((exc: unknown) => console.error(`telegram: xulosa: ${exc instanceof Error ? exc.message : String(exc)}`)).finally(() => (digesting = false));
        }
        if (Date.now() - alertsAt >= ALERTS_EVERY_MS) {
            alertsAt = Date.now();
            void handler.sendAlerts().catch((exc: unknown) => console.error(`telegram: ogohlantirish: ${exc instanceof Error ? exc.message : String(exc)}`));
        }
        for (const u of updates) {
            offset = Math.max(offset, u.update_id + 1);
            void handler.handle(u).catch((exc: unknown) => console.error(`telegram: xabar ishlanmadi: ${exc instanceof Error ? (exc.stack ?? exc.message) : String(exc)}`));
        }
    }
    botStopped(db);
    out("Telegram bot to'xtadi");
}
