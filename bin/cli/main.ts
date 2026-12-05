import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { DemoSource, loadMapping, makeSource, ODataClient, type SourceName } from "@/server/connectors";
import { closeAllDbs, initDb, openDb } from "@/server/core/db";
import { dailyBackup, verifyBackup } from "@/server/core/db/backups";
import { errorLogPath, readErrors } from "@/server/core/errorLog";
import { nowLocal } from "@/server/core/dates";
import { parseDate, today } from "@/server/core/dates";
import { HubError } from "@/server/core/errors";
import { reconcile } from "@/server/core/reconcile";
import { EXIT, KINDS, runSteps, runWorker, type JobKind } from "@/server/core/jobs";
import { load, pendingModules, type CliArgs, type CliCommand, type ModuleManifest } from "@/server/core/registry";
import { loadSettings, projectRoot, type Settings } from "@/server/core/settings";
import { syncStockAt } from "@/server/modules/base";
import { backfillBalances, loadRules, monthEnds } from "@/server/modules/finance";

import { flag, opt, parseArgs, UsageError, type Spec } from "./args";
import { agentCommand } from "./agent";
import { cmdUser, terminalIo, USER_SPEC, type Io } from "./user";

type Command = { help: string; spec?: Spec; run: (args: CliArgs, settings: Settings, io: Io) => Promise<number> | number };

export type Deps = { settings?: Settings; modules?: ModuleManifest[]; io?: Io; makeSource?: typeof makeSource };

const RUN_SPEC: Spec = { values: ["source", "as-of", "wait-min"], flags: ["full-history", "telegram"] };

function asOf(args: CliArgs): string {
    const v = opt(args, "as-of");
    if (v === undefined) return today();
    try {
        return parseDate(v);
    } catch {
        throw new UsageError(`--as-of YYYY-MM-DD bo'lishi kerak: ${v}`);
    }
}

function sourceName(args: CliArgs): SourceName {
    const v = opt(args, "source") ?? "odata";
    if (v !== "odata" && v !== "demo") throw new UsageError(`--source odata yoki demo bo'lishi kerak: ${v}`);
    return v;
}

const waitMs = (args: CliArgs) => Number(opt(args, "wait-min") ?? 30) * 60_000;

function holdsRealData(path: string): boolean {
    if (path === ":memory:" || !existsSync(path)) return false;
    const db = new DatabaseSync(path, { readOnly: true });
    try {
        return db.prepare("SELECT 1 FROM sync_log WHERE source LIKE 'odata%' LIMIT 1").get() !== undefined;
    } catch {
        return false;
    } finally {
        db.close();
    }
}

function platform(io: Io, modules: ModuleManifest[], sourceFor: typeof makeSource = makeSource): Record<string, Command> {
    const steps = (settings: Settings, args: CliArgs, kinds: readonly JobKind[], extra: { telegram?: boolean } = {}) => {
        const name = sourceName(args);
        if (name === "demo" && holdsRealData(settings.databasePath)) {
            throw new UsageError(`--source demo: ${settings.databasePath} bazasida 1C ma'lumoti bor, soxta ma'lumot yozilmaydi. Demo uchun: hub demo`);
        }
        return runSteps(settings, kinds, {
            asOf: asOf(args),
            source: sourceFor(name, settings),
            fullHistory: flag(args, "full-history"),
            modules,
            waitMs: waitMs(args),
            say: io.out,
            ...extra,
        });
    };
    return {
        "init-db": {
            help: "hub bazasida jadvallarni yaratish / migratsiya",
            run: async (_a, s) => {
                io.out(`Baza tayyor: ${s.databasePath} (${await initDb(s.databasePath, modules)})`);
                return 0;
            },
        },
        check: { help: "1C OData aloqasi va mapping'ni tekshirish", run: (_a, s) => cmdCheck(s, io) },
        reconcile: {
            help: "nazorat raqamlari: Hub va 1C solishtiriladi, farq bo'lsa davr qayta yuklanadi [--no-resync] [--window-days 60]",
            spec: { values: ["source", "as-of", "wait-min", "window-days"], flags: ["no-resync"] },
            run: async (a, s) => {
                const name = sourceName(a);
                if (name === "demo" && holdsRealData(s.databasePath)) throw new UsageError(`--source demo: ${s.databasePath} bazasida 1C ma'lumoti bor`);
                const day = asOf(a);
                await initDb(s.databasePath, modules);
                const db = openDb(s.databasePath);
                const source = sourceFor(name, s);
                const resync = flag(a, "no-resync")
                    ? undefined
                    : async () => void (await runSteps(s, ["sync"], { asOf: day, source, modules, waitMs: waitMs(a), say: io.out }));
                const days = opt(a, "window-days");
                if (days !== undefined && !(Number.isInteger(Number(days)) && Number(days) > 0)) throw new UsageError(`--window-days musbat butun son: ${days}`);
                const res = await reconcile(db, modules, source, day, { resync, windowDays: days === undefined ? undefined : Number(days) });
                const n = (v: number) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(v);
                for (const r of res.rows) {
                    io.out(`${r.ok ? "OK  " : "FARQ"} ${r.control} ${r.period}: hub ${n(r.hub)}, 1C ${n(r.onec)}, farq ${n(r.diff)}${r.reloaded ? " (qayta yuklandi)" : ""}${r.note ? ` [${r.note}]` : ""}`);
                }
                return res.ok ? 0 : EXIT.PARTIAL;
            },
        },
        modules: {
            help: "yoqilgan modullar (config/hub.yaml)",
            run: () => {
                for (const m of modules) {
                    const deps = (m.depends ?? []).join(", ") || "-";
                    io.out(`${m.name.padEnd(12)} ${m.title.padEnd(22)} depends: ${deps.padEnd(14)} jadvallar: ${(m.tables ?? []).length}, view: ${(m.views ?? []).length}`);
                }
                const pending = pendingModules();
                if (pending.length) io.out(`hali ko'chirilmagan (o'tkazib yuborildi): ${pending.join(", ")}`);
                return 0;
            },
        },
        discover: {
            help: "1C'da nashr qilingan obyektlar ro'yxati [--filter matn]",
            spec: { values: ["filter"] },
            run: async (a, s) => {
                let sets = await new ODataClient(s.odata).entitySets();
                const f = opt(a, "filter");
                if (f) sets = sets.filter((x) => x.toLowerCase().includes(f.toLowerCase()));
                io.out(sets.length ? sets.join("\n") : "Hech narsa topilmadi.");
                return 0;
            },
        },
        sample: {
            help: "obyektdan bir nechta qator ko'rish: sample <path> [--top 3]",
            spec: { values: ["top"] },
            run: async (a, s) => {
                const [path] = a.positional;
                if (!path || a.positional.length > 1) throw new UsageError("hub sample <path> [--top 3]");
                const top = Number(opt(a, "top") ?? 3);
                const rows: unknown[] = [];
                for await (const r of new ODataClient(s.odata).iterRows(path, { pageSize: top })) {
                    rows.push(r);
                    if (rows.length >= top) break;
                }
                io.out(JSON.stringify(rows, null, 2));
                return 0;
            },
        },
        sync: { help: "1C'dan ma'lumotni hub'ga tortish (sync qadamlari)", spec: RUN_SPEC, run: (a, s) => steps(s, a, ["sync"]) },
        run: { help: "sync + hisob + xabarlar (cron / n8n uchun)", spec: RUN_SPEC, run: (a, s) => steps(s, a, KINDS, { telegram: flag(a, "telegram") }) },
        demo: {
            help: "1C'siz to'liq zanjir: soxta ma'lumot -> data/demo.db",
            spec: { values: ["as-of"] },
            run: (a, s) => {
                const demo: Settings = { ...s, databasePath: join(projectRoot(), "data", "demo.db") };
                return runSteps(demo, KINDS, { asOf: asOf(a), source: new DemoSource(), modules, say: io.out });
            },
        },
        backfill: {
            help: "o'tgan oylar oxiridagi qoldiqlar 1C'dan (pul, qarzlar, ombor): aylanma kapital trendi uchun [--months 12] [--force]",
            spec: { values: ["source", "months"], flags: ["force"] },
            run: async (a, s) => {
                const months = Number(opt(a, "months") ?? 12);
                if (!Number.isInteger(months) || months < 1 || months > 36) throw new UsageError(`--months 1..36 bo'lishi kerak: ${opt(a, "months")}`);
                if (!modules.some((m) => m.name === "finance")) throw new HubError("moliya moduli yoqilmagan (config/hub.yaml)");
                const target: Settings = sourceName(a) === "demo" ? { ...s, databasePath: join(projectRoot(), "data", "demo.db") } : s;
                await initDb(target.databasePath, modules);
                const db = openDb(target.databasePath);
                const source = sourceFor(sourceName(a), target);
                io.out(`Baza: ${target.databasePath}`);
                const res = await backfillBalances(db, source, loadRules(), monthEnds(months, today()), {
                    force: flag(a, "force"),
                    stockAt: (day) => syncStockAt(db, source, day),
                    say: io.out,
                });
                io.out(`Tayyor: ${res.filter((r) => !r.skipped).length} kun yozildi, ${res.filter((r) => r.skipped).length} tasi oldin bor edi.`);
                return 0;
            },
        },
        backup: {
            help: "bazaning bugungi nusxasi data/backups/ ga (14 kunlik aylanish) [--verify fayl]",
            spec: { values: ["verify"], flags: ["force"] },
            run: async (a, s) => {
                const file = opt(a, "verify");
                if (file) {
                    const r = verifyBackup(file);
                    io.out(r.ok ? `Nusxa butun: ${r.tables} ta jadval` : `Nusxa buzilgan: ${r.error}`);
                    return r.ok ? EXIT.OK : EXIT.FAIL;
                }
                const res = await dailyBackup(openDb(s.databasePath), { force: flag(a, "force") });
                if (!res) return EXIT.FAIL;
                io.out(`Nusxa: ${res.file}${res.copy ? `, tashqi nusxa: ${res.copy}` : ""}${res.removed.length ? `, o'chirildi: ${res.removed.length}` : ""}`);
                return EXIT.OK;
            },
        },
        errors: {
            help: "worker, 1C yangilash va agent xatolari (logs/hub-errors.jsonl) [--days 1]",
            spec: { values: ["days"] },
            run: (a) => {
                const days = Number(opt(a, "days") ?? 1);
                const list = readErrors(nowLocal(new Date(Date.now() - days * 86_400_000)));
                if (!list.length) io.out(`Xato yo'q (${days} kun, ${errorLogPath()}).`);
                for (const e of list) io.out(`${e.at} ${e.where}: ${e.message}`);
                return list.length ? EXIT.FAIL : EXIT.OK;
            },
        },
        worker: { help: "jadval bo'yicha 1C yangilash va \"Hozir yangilash\" so'rovlari (uzluksiz)", run: (_a, s) => cmdWorker(s, io) },
        agent: agentCommand(io, modules),
    };
}

async function cmdCheck(settings: Settings, io: Io): Promise<number> {
    const sets = new Set(await new ODataClient(settings.odata).entitySets());
    const m = loadMapping();
    io.out(`1C bilan aloqa bor. Nashr qilingan obyektlar: ${sets.size}`);
    const needed: [string, string | undefined][] = [
        ["products", m.products?.entity],
        ["consumption", m.consumption?.register],
        ["stock", m.stock?.register],
    ];
    if (m.sales_facts) needed.push(["sales_facts", m.sales_facts.register]);
    for (const [kind, c] of Object.entries(m.catalogs ?? {})) needed.push([kind, c.entity]);
    let ok = true;
    for (const [role, name] of needed) {
        const found = Boolean(name && sets.has(name));
        ok &&= found;
        io.out(`  [${found ? "OK" : "YO`Q"}] ${role}: ${name}`);
    }
    if (!ok) io.out("Topilmaganlarini 'hub discover --filter ...' bilan qidiring va config/odata_mapping.yaml'ni moslang.");
    return ok ? EXIT.OK : EXIT.FAIL;
}

async function cmdWorker(settings: Settings, io: Io): Promise<number> {
    if (!settings.odata.baseUrl) {
        console.error("XATO: .env'da ODATA_BASE_URL yo'q - worker 1C'ni yangilay olmaydi.");
        return EXIT.ERROR;
    }
    const stop = new AbortController();
    for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => stop.abort());
    io.out("Worker ishga tushdi (to'xtatish: Ctrl+C)");
    await runWorker(settings, { signal: stop.signal, say: io.out });
    return EXIT.OK;
}

function moduleCommands(modules: ModuleManifest[]): Record<string, CliCommand> {
    return Object.fromEntries(modules.flatMap((m) => m.cli?.() ?? []).map((c) => [c.name, c]));
}

function help(cmds: Record<string, { help: string }>): string {
    const lines = Object.entries(cmds).map(([n, c]) => `  ${n.padEnd(10)} ${c.help}`);
    return ["hub <buyruq> [parametrlar]   (npm run hub -- <buyruq>)", "", ...lines, `  ${"user".padEnd(10)} dashboard foydalanuvchilari`].join("\n");
}

export async function main(argv: string[], deps: Deps = {}): Promise<number> {
    const io = deps.io ?? terminalIo();
    const tokens = argv.filter((t) => t !== "-v" && t !== "--verbose");
    try {
        const settings = deps.settings ?? loadSettings();
        const modules = deps.modules ?? (await load());
        const cmds = platform(io, modules, deps.makeSource);
        const extra = moduleCommands(modules);
        const [name, ...rest] = tokens;
        if (!name || name === "-h" || name === "--help") {
            io.out(help({ ...cmds, ...extra }));
            return name ? 0 : 2;
        }
        if (name === "user") return await cmdUser(parseArgs(rest, USER_SPEC), settings, modules, io);
        const cmd = cmds[name] ?? extra[name];
        if (!cmd) throw new UsageError(`noma'lum buyruq: ${name}\n\n${help({ ...cmds, ...extra })}`);
        return await cmd.run(parseArgs(rest, cmd.spec ?? {}), settings, io);
    } catch (exc) {
        if (exc instanceof UsageError) {
            console.error(`hub: ${exc.message}`);
            return 2;
        }
        if (exc instanceof HubError) {
            console.error(`XATO: ${exc.message}`);
            return EXIT.ERROR;
        }
        console.error(exc);
        return EXIT.FAIL;
    } finally {
        if (!deps.settings) closeAllDbs();
    }
}
