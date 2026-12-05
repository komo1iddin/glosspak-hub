import "server-only";

import { grants, listUsers } from "@/server/core/auth";
import { initDb, openDb } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { load, type CliCommand } from "@/server/core/registry";

import { knownCategories, scopeOf, setScope } from "./scope";

const isPortal = (g: string) => g === "portal" || g.startsWith("portal.");

export function commands(): CliCommand[] {
    return [
        {
            name: "portal",
            help: 'Menejerlar portali: scope <login> "<kategoriya>"... | scope <login> --clear | list | categories',
            usage: 'hub portal scope <login> "Category A" ["Boshqa kategoriya" ...] | hub portal scope <login> --clear | hub portal list | hub portal categories',
            spec: { flags: ["clear"] },
            run: async (a, s, io) => {
                await initDb(s.databasePath, await load());
                const db = openDb(s.databasePath);
                const [action, ...rest] = a.positional;
                if (action === "categories") {
                    for (const c of knownCategories(db)) io.out(c);
                    return 0;
                }
                if (action === "list") {
                    for (const u of listUsers(db)) {
                        const perms = grants(db, u.id).filter(isPortal);
                        if (!perms.length) continue;
                        io.out(`${u.username.padEnd(20)} ruxsatlar: ${perms.join(", ").padEnd(40)} doira: ${scopeOf(db, u.id).join(", ") || "- (hech narsa ko'rmaydi)"}`);
                    }
                    return 0;
                }
                if (action === "scope") {
                    const [username, ...categories] = rest;
                    if (!username) throw new HubError('hub portal scope <login> "<kategoriya>"...', "usage");
                    if (a.options.clear) {
                        setScope(db, username, []);
                        io.out(`Doira bo'shatildi (hech narsa ko'rmaydi): ${username}`);
                        return 0;
                    }
                    if (!categories.length) throw new HubError('kategoriya yozing yoki --clear: hub portal scope <login> "<kategoriya>"...', "usage");
                    io.out(`Doira: ${username} -> ${setScope(db, username, categories).join(", ")}`);
                    return 0;
                }
                throw new HubError("hub portal scope | list | categories", "usage");
            },
        },
    ];
}
