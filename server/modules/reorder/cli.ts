import "server-only";

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve as resolvePath } from "node:path";

import { parseDate, today } from "@/server/core/dates";
import { initDb, openDb } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { runSteps } from "@/server/core/jobs";
import type { CliArgs, CliCommand, CliIo } from "@/server/core/registry";
import type { Settings } from "@/server/core/settings";

import { backtest } from "./backtest";
import { loadProfile, loadRules } from "./config";
import { dailyHistory } from "./history";
import { latestRun, runResults } from "./service";
import { syncApprovedTransit } from "./orderTransit";
import { applyReceipts } from "./receipts";
import { isShipmentStage, listShipments, setStage, SHIPMENT_STAGES } from "./shipments";
import { runningOut } from "./signals";
import { thousands } from "./pyfmt";
import { rerunLatest, rerunText } from "./runner";
import { parsedProducts, parsedTotal, parseTransit, unmatchedText } from "./transit";
import { applyTransit } from "./transitApply";
import { templateFilename, transitTemplate } from "./transitTemplate";

const str = (a: CliArgs, k: string) => (typeof a.options[k] === "string" ? (a.options[k] as string) : undefined);

function asOf(a: CliArgs): string {
    const v = str(a, "as-of");
    if (v === undefined) return today();
    try {
        return parseDate(v);
    } catch {
        throw new HubError(`--as-of YYYY-MM-DD bo'lishi kerak: ${v}`, "usage");
    }
}

async function cmdReorder(a: CliArgs, settings: Settings, io: CliIo): Promise<number> {
    return runSteps(settings, ["calc"], { asOf: asOf(a), telegram: a.options.telegram === true, out: str(a, "out"), say: io.out });
}

async function cmdTransit(a: CliArgs, settings: Settings, out: CliIo["out"]): Promise<number> {
    const [action, file] = a.positional;
    if (action !== "template" && action !== "import") throw new HubError("hub transit template [--out fayl] | import <fayl> [--dry-run]", "usage");
    await initDb(settings.databasePath);
    const db = openDb(settings.databasePath);
    if (action === "template") {
        const path = resolvePath(  str(a, "out") ?? join(settings.reportsDir, templateFilename(today())));
        mkdirSync(  dirname(path), { recursive: true });
        writeFileSync(  path, await transitTemplate(db, settings.telegramLocale));
        out(`Shablon: ${path}`);
        return 0;
    }
    if (!file) throw new HubError("hub transit import <fayl> [--dry-run]", "usage");
    const parsed = await parseTransit(db, readFileSync(  file));
    for (const u of parsed.unmatched) out(`  ! ${unmatchedText(u)}`);
    if (a.options["dry-run"] === true) {
        out(`Tekshiruv: ${parsedProducts(parsed)} mahsulot, ${thousands(parsedTotal(parsed))} dona (yuklanmadi)`);
        return 0;
    }
    const imp = applyTransit(db, parsed, basename(file), "cli");
    out(`Import #${imp.id}: ${imp.products} mahsulot, ${thousands(imp.totalQty)} dona`);
    out(rerunText(await rerunLatest(db, loadRules(), settings.reportsDir, settings.telegramLocale)));
    return 0;
}

const pct = (a: number, b: number) => (b ? `${(((a - b) / Math.abs(b)) * 100).toFixed(1)}%` : "-");

async function cmdBacktest(a: CliArgs, settings: Settings, out: CliIo["out"]): Promise<number> {
    const db = openDb(settings.databasePath);
    const rules = loadRules();
    const base = loadProfile(rules);
    const n = (k: string) => (str(a, k) !== undefined ? Number(str(a, k)) : undefined);
    const safety = str(a, "safety")?.split(",").map(Number);
    const profile: typeof base = {
        ...base,
        leadDays: n("lead") ?? base.leadDays,
        oneOffFactor: n("one-off") ?? base.oneOffFactor,
        growthMax: n("growth-max") ?? base.growthMax,
        safetyDays: safety && safety.length === 3 && safety.every(Number.isFinite) ? { A: safety[0], B: safety[1], C: safety[2] } : base.safetyDays,
    };
    const h = dailyHistory(db, rules, profile);
    if (!h.products.length) throw new HubError("Koala mahsulotlari ro'yxati bo'sh (reorder sync)", "usage");
    const fromArg = str(a, "from");
    const from = fromArg ? Math.max(h.dates.indexOf(fromArg), h.docsFrom) : h.docsFrom;
    const r = backtest({ dates: h.dates, from: from < 0 ? h.docsFrom : from, to: h.dates.length, products: h.products, profile, rules });

    out(`Davr: ${r.from} - ${r.to} (${r.days} kun), ${r.products.length} mahsulot; yetkazish ${profile.leadDays} kun, ko'rib chiqish ${profile.reviewDays} kun, zaxira A ${profile.safetyDays.A} / B ${profile.safetyDays.B} / C ${profile.safetyDays.C} kun`);
    const worst = (src: "month" | "snapshot") => {
        const list = h.checks.filter((c) => c.source === src);
        const d = list.map((c) => Math.abs(c.rebuilt - c.actual) / Math.max(Math.abs(c.actual), 1));
        return list.length ? `${list.length} ta, eng katta farq ${(Math.max(...d) * 100).toFixed(1)}%, o'rtacha ${((d.reduce((x, y) => x + y, 0) / d.length) * 100).toFixed(1)}%` : "yo'q";
    };
    out(`Qoldiq tiklanishi 1C bilan: oy oxiri ${worst("month")}; kunlik qoldiq ${worst("snapshot")}`);
    const drifted = new Set(h.drift.map((d) => d.key));
    out(`Mahsulot bo'yicha: ${drifted.size} ta mahsulotda biror oy oxirida farq 5% (va bir kunlik sotuv) dan katta, ${h.drift.length} ta mahsulot-oy`);
    out("");
    out("Hisob        | tovarsiz kun | sotilmay qolgan | o'rtacha zaxira (dona) | o'rtacha zaxira (so'm) | zakazlar | zakaz (dona)");
    for (const k of ["actual", "old", "new"] as const) {
        const m = r.total[k];
        const name = { actual: "haqiqatda   ", old: "eski qoida  ", new: "yangi qoida " }[k];
        out(`${name} | ${String(m.stockoutDays).padStart(12)} | ${thousands(Math.round(m.lostQty)).padStart(15)} | ${thousands(Math.round(m.avgStockQty)).padStart(22)} | ${thousands(Math.round(m.avgStockValue)).padStart(22)} | ${String(k === "actual" ? "-" : m.orders).padStart(8)} | ${k === "actual" ? "-" : thousands(Math.round(m.orderedQty))}`);
    }
    out(`Yangi eskiga: tovarsiz kun ${pct(r.total.new.stockoutDays, r.total.old.stockoutDays)}, o'rtacha zaxira ${pct(r.total.new.avgStockQty, r.total.old.avgStockQty)} (dona), ${pct(r.total.new.avgStockValue, r.total.old.avgStockValue)} (so'm)`);
    out("");
    out("Tovarsiz kun oylar bo'yicha (haqiqatda / eski / yangi):");
    const months = [...new Set(r.products.length ? Object.keys({ ...r.total.actual.byMonth, ...r.total.old.byMonth, ...r.total.new.byMonth }) : [])].sort();
    out(months.map((m) => `${m}: ${r.total.actual.byMonth[m] ?? 0} / ${r.total.old.byMonth[m] ?? 0} / ${r.total.new.byMonth[m] ?? 0}`).join("; "));
    out("");
    for (const c of ["A", "B", "C"] as const) {
        const list = r.products.filter((p) => p.abc === c);
        const s = (k: "actual" | "old" | "new", f: "stockoutDays" | "avgStockQty") => Math.round(list.reduce((x, p) => x + p[k][f], 0));
        out(`${c} (${list.length} ta): tovarsiz kun haqiqatda ${s("actual", "stockoutDays")}, eski ${s("old", "stockoutDays")}, yangi ${s("new", "stockoutDays")}; zaxira (dona) haqiqatda ${thousands(s("actual", "avgStockQty"))}, eski ${thousands(s("old", "avgStockQty"))}, yangi ${thousands(s("new", "avgStockQty"))}`);
    }
    const json = str(a, "json");
    if (json) {
        writeFileSync(  json, JSON.stringify({ result: r, checks: h.checks, profile }, null, 2));
        out(`JSON: ${json}`);
    }
    return 0;
}

function cmdSignal(settings: Settings, out: CliIo["out"]): number {
    const db = openDb(settings.databasePath);
    const rules = loadRules();
    const run = latestRun(db);
    if (!run) throw new HubError("Koala hisobi hali yo'q: avval `hub reorder`", "usage");
    const list = runningOut(db, runResults(db, run.id), rules, loadProfile(rules));
    if (list === null) {
        out("1C hujjatlari nusxasi yo'q: signal hisoblanmadi");
        return 0;
    }
    out(`Hisob #${run.id} (${run.asOf}): yangi qoida bo'yicha tugayapti ${list.length} ta`);
    for (const r of list) out(`  ${r.code} [${r.abc}] ${r.name}: ${Math.floor(r.days)} kunga, talab ${r.rate.toFixed(1)}/kun, zakaz ~${thousands(r.qty)}`);
    return 0;
}

function cmdShipments(a: CliArgs, settings: Settings, out: CliIo["out"]): number {
    const db = openDb(settings.databasePath);
    const [action, idArg, stageArg] = a.positional;
    if (action === "stage") {
        const id = Number(idArg);
        if (!Number.isInteger(id) || !stageArg || !isShipmentStage(stageArg)) throw new HubError(`hub supply stage <id> <${SHIPMENT_STAGES.join("|")}> [--date YYYY-MM-DD]`, "usage");
        setStage(db, id, stageArg, "cli", str(a, "date") ?? today());
        out(`Yuk №${id}: ${stageArg}`);
        return 0;
    }
    if (action === "receive") {
        const rules = loadRules();
        syncApprovedTransit(db);
        const r = applyReceipts(db, loadProfile(rules));
        out(`1C kirimi: yopildi ${r.closed.length} (${r.closed.join(", ") || "-"}), qayta ochildi ${r.reopened.length}`);
        return 0;
    }
    const list = listShipments(db);
    if (!list.length) out("Yuk yo'q");
    for (const s of list) {
        const qty = s.lines.reduce((x, l) => x + l.qty, 0);
        const got = s.lines.reduce((x, l) => x + l.received, 0);
        out(`№${s.id} [${s.closedBy ? `yopilgan ${s.closedOn} (${s.closedBy})` : s.stage}] ${s.source}${s.orderId ? ` buyurtma №${s.orderId}` : ""}: buyurtma ${s.orderedOn}, kutilgan ${s.eta ?? "-"}, ${s.lines.length} mahsulot, ${thousands(qty)} dona, kelgan ${thousands(got)}${s.excelMissingAt ? ", Excel'da yo'q" : ""}`);
    }
    return 0;
}

export function commands(): CliCommand[] {
    const supply: CliCommand = {
        name: "supply",
        help: "ta'minot: backtest - eski va yangi qoida tarixiy datada [--from YYYY-MM-DD] [--json fayl] [--lead N] [--safety A,B,C] [--one-off N] [--growth-max N]",
        usage: "hub supply backtest [--from YYYY-MM-DD] [--json fayl] | signal | shipments | stage <id> <bosqich> [--date] | receive",
        spec: { values: ["from", "json", "lead", "safety", "one-off", "growth-max", "date"], flags: [] },
        run: (a, s, io) => {
            if (a.positional[0] === "signal") return Promise.resolve(cmdSignal(s, io.out));
            if (["shipments", "stage", "receive"].includes(a.positional[0] ?? "")) return Promise.resolve(cmdShipments(a, s, io.out));
            if (a.positional[0] !== "backtest") throw new HubError("hub supply backtest [--from YYYY-MM-DD] [--json fayl] | hub supply signal", "usage");
            return cmdBacktest(a, s, io.out);
        },
    };
    const reorder: CliCommand = {
        name: "reorder",
        help: "Eron buyurtma hisobini chiqarish (Excel) [--as-of YYYY-MM-DD] [--out fayl] [--telegram]",
        spec: { values: ["as-of", "out"], flags: ["telegram"] },
        run: cmdReorder,
    };
    const transit: CliCommand = {
        name: "transit",
        help: "yo'ldagi tovar (1C'da yo'q): template [--out fayl] | import <fayl> [--dry-run]",
        usage: "hub transit template [--out fayl] | hub transit import <fayl> [--dry-run]",
        spec: { values: ["out"], flags: ["dry-run"] },
        run: (a, s, io) => cmdTransit(a, s, io.out),
    };
    return [reorder, transit, supply];
}
