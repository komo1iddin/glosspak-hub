import "server-only";

import { findUser, grants } from "@/server/core/auth";
import { initDb, openDb } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import type { CliArgs, CliCommand, CliIo } from "@/server/core/registry";
import type { Settings } from "@/server/core/settings";

import { PERMISSION } from "../api";
import { CODE_TTL_MS, linkedAccounts, newLinkCode, TELEGRAM_PERMISSION, unlink } from "./accounts";
import { BotApi } from "./botApi";
import { runTelegram } from "./poll";

const USAGE = "hub telegram run | link <login> | unlink <login> | status";

async function userId(settings: Settings, login: string | undefined): Promise<{ id: number; perms: string[] }> {
    if (!login) throw new HubError(USAGE, "usage");
    await initDb(settings.databasePath);
    const db = openDb(settings.databasePath);
    const u = findUser(db, login);
    if (!u) throw new HubError(`Foydalanuvchi topilmadi: ${login}`, "usage");
    return { id: u.id, perms: grants(db, u.id) };
}

async function cmdLink(settings: Settings, login: string | undefined, out: (s: string) => void): Promise<number> {
    const u = await userId(settings, login);
    const code = newLinkCode(openDb(settings.databasePath), u.id);
    const minutes = CODE_TTL_MS / 60_000;
    if (settings.telegramAssistantToken) {
        const me = await new BotApi(settings.telegramAssistantToken).getMe();
        out(`Ulash havolasi (${minutes} daqiqa amal qiladi, bir marta): https://t.me/${me.username}?start=${code}`);
    } else {
        out(`Ulash kodi (${minutes} daqiqa): ${code}`);
        out("TELEGRAM_ASSISTANT_TOKEN .env'da yo'q: havola uchun bot nomi kerak (https://t.me/<bot>?start=<kod>).");
    }
    const lacking = [PERMISSION, TELEGRAM_PERMISSION].filter((p) => !u.perms.includes(p));
    if (lacking.length) out(`Diqqat: ${login} da ruxsat yo'q: ${lacking.join(", ")} (hub user grant ${login} <ruxsat>). Bot unga javob bermaydi.`);
    return 0;
}

async function cmdRun(settings: Settings, out: (s: string) => void): Promise<number> {
    const stop = new AbortController();
    const abort = () => stop.abort();
    process.once("SIGINT", abort);
    process.once("SIGTERM", abort);
    try {
        await runTelegram(settings, { signal: stop.signal, out });
    } finally {
        process.off("SIGINT", abort);
        process.off("SIGTERM", abort);
    }
    return 0;
}

export function telegramCommand(): CliCommand {
    return {
        name: "telegram",
        help: "AI yordamchi Telegram'da: run | link <login> | unlink <login> | status",
        usage: USAGE,
        run: async (a: CliArgs, s: Settings, io: CliIo) => {
            const [action, login] = a.positional;
            if (action === "run") return cmdRun(s, io.out);
            if (action === "link") return cmdLink(s, login, io.out);
            if (action === "unlink") {
                const u = await userId(s, login);
                io.out(unlink(openDb(s.databasePath), u.id) ? `${login}: Telegram uzildi` : `${login}: Telegram ulanmagan edi`);
                return 0;
            }
            if (action === "status") {
                await initDb(s.databasePath);
                const list = linkedAccounts(openDb(s.databasePath));
                if (!list.length) io.out("Telegram'ga ulangan foydalanuvchi yo'q");
                for (const l of list) io.out(`${l.login.padEnd(16)} tg ${l.tgUserId}  ulangan ${l.linkedAt}  suhbat ${l.chatId ?? "-"}`);
                io.out(s.telegramAssistantToken ? "Bot tokeni bor" : "TELEGRAM_ASSISTANT_TOKEN yo'q");
                return 0;
            }
            throw new HubError(USAGE, "usage");
        },
    };
}
