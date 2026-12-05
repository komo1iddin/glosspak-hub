import { createInterface } from "node:readline";

import { addUser, disableTotp, disableUser, findUser, grants, hasTotp, listUsers, setGrant, setPassword } from "@/server/core/auth";
import { initDb, openDb } from "@/server/core/db";
import { parseDateTime } from "@/server/core/dates";
import { HubError } from "@/server/core/errors";
import { knownPermissions, type CliArgs, type ModuleManifest } from "@/server/core/registry";
import type { Settings } from "@/server/core/settings";

import { expect, flag, UsageError } from "./args";

export type Io = {
    out: (line: string) => void;
    readStdinLine: () => Promise<string>;
    prompt: (question: string) => Promise<string>;
};

export const USER_SPEC = { flags: ["password-stdin"] };

async function readPassword(args: CliArgs, io: Io): Promise<string> {
    if (flag(args, "password-stdin")) {
        return (await io.readStdinLine()).replace(/^﻿/, "").replace(/[\r\n]+$/, "");
    }
    const p1 = await io.prompt("Parol: ");
    if ((await io.prompt("Parolni takrorlang: ")) !== p1) throw new HubError("Parollar bir xil emas");
    return p1;
}

function fmt(v: string | null): string {
    const d = parseDateTime(v);
    if (!d) return "-";
    const p = (n: number) => String(n).padStart(2, "0");
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export async function cmdUser(args: CliArgs, settings: Settings, modules: ModuleManifest[], io: Io): Promise<number> {
    const [action, ...rest] = args.positional;
    const sub: CliArgs = { positional: rest, options: args.options };
    await initDb(settings.databasePath, modules);
    const db = openDb(settings.databasePath);
    const known = knownPermissions(modules);
    switch (action) {
        case "list":
            expect(sub, []);
            for (const u of listUsers(db)) {
                const perms = grants(db, u.id).join(", ") || "-";
                io.out(`${u.username.padEnd(20)} ${(u.is_active ? "faol" : "o`chirilgan").padEnd(10)} oxirgi kirish: ${fmt(u.last_login_at).padEnd(16)} ruxsatlar: ${perms}`);
            }
            return 0;
        case "perms":
            expect(sub, []);
            for (const [name, what] of known) io.out(`${name.padEnd(20)} ${what}`);
            return 0;
        case "add": {
            const [username] = expect(sub, ["username"]);
            await addUser(db, username, await readPassword(sub, io));
            io.out(`Foydalanuvchi yaratildi: ${username}`);
            return 0;
        }
        case "passwd": {
            const [username] = expect(sub, ["username"]);
            await setPassword(db, username, await readPassword(sub, io));
            io.out(`Parol o'zgartirildi: ${username}`);
            return 0;
        }
        case "disable": {
            const [username] = expect(sub, ["username"]);
            disableUser(db, username);
            io.out(`O'chirildi (kira olmaydi): ${username}`);
            return 0;
        }
        case "2fa-reset": {
            const [username] = expect(sub, ["username"]);
            const u = findUser(db, username);
            if (!u) throw new HubError(`'${username}' topilmadi`, "user_not_found");
            if (!hasTotp(db, u.id)) {
                io.out(`${username}: 2FA ulanmagan, o'zgarish yo'q`);
                return 0;
            }
            disableTotp(db, u.id, null, "reset");
            io.out(`${username}: 2FA o'chirildi (jurnalga yozildi). Keyingi kirishda qayta ulaydi.`);
            return 0;
        }
        case "grant":
        case "revoke": {
            const [username, permission] = expect(sub, ["username", "permission"]);
            setGrant(db, username, permission, action === "grant", known);
            io.out(
                `${username}: ${permission} ${action === "grant" ? "berildi" : "olib tashlandi"} (darhol amal qiladi, web'ni qayta ishga tushirish shart emas)`,
            );
            return 0;
        }
        default:
            throw new UsageError("hub user list | perms | add <login> | passwd <login> | disable <login> | 2fa-reset <login> | grant <login> <ruxsat> | revoke <login> <ruxsat>");
    }
}

export function terminalIo(): Io {
    return {
        out: (line) => console.log(line),
        readStdinLine: () =>
            new Promise((resolve) => {
                const rl = createInterface({ input: process.stdin });
                let done = false;
                rl.once("line", (line) => {
                    done = true;
                    rl.close();
                    resolve(line);
                });
                rl.once("close", () => !done && resolve(""));
            }),
        prompt: (question) =>
            new Promise((resolve) => {
                const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
                const w = rl as unknown as { _writeToOutput: (s: string) => void };
                w._writeToOutput = (s: string) => {
                    if (s.includes(question)) process.stdout.write(question);
                };
                rl.question(question, (answer) => {
                    process.stdout.write("\n");
                    rl.close();
                    resolve(answer);
                });
            }),
    };
}
