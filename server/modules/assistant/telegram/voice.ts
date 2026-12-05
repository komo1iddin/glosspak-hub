import "server-only";

import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { nowLocal } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import type { STT } from "@/server/core/stt";
import { allOrgs } from "@/server/modules/base";

import type { Bot } from "./botApi";

export const VOICE_MAX_S = 120;

export const whisperLanguage = (locale: string): string => (locale === "ru" ? "ru" : "uz");

export async function saveSample(dir: string, id: string, audio: Uint8Array, heard: string, language: string): Promise<void> {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${id}.ogg`), audio);
    await writeFile(join(dir, `${id}.txt`), `${language}\n${heard}\n`, "utf8");
}

export const sampleId = (now = new Date()): string => nowLocal(now).replace(/[-: ]/g, "").replace(/^(\d{8})/, "$1-");

export const FIX = "fix:";

export async function saveTruth(dir: string, id: string, text: string): Promise<boolean> {
    if (!/^\d{8}-\d{6}$/.test(id) || !existsSync(join(dir, `${id}.ogg`))) return false;
    await writeFile(join(dir, `${id}.truth.txt`), `${text.trim()}\n`, "utf8");
    return true;
}

export type Heard = { text: string; id: string } | { error: "failed" | "empty" };

export async function hear(c: { bot: Bot; stt: STT; db: Db; samplesDir: string; log: (line: string) => void }, fileId: string, locale: string): Promise<Heard> {
    const id = sampleId();
    let text: string;
    try {
        const audio = await c.bot.downloadFile(fileId);
        const language = whisperLanguage(locale);
        text = (await c.stt.transcribe(audio, "voice.ogg", language)).text;
        if (c.samplesDir) await saveSample(c.samplesDir, id, audio, text, language).catch((exc: unknown) => c.log(`telegram: ovoz namunasi saqlanmadi: ${exc instanceof Error ? exc.message : String(exc)}`));
    } catch (exc) {
        c.log(`telegram: ovoz matnga aylanmadi: ${exc instanceof Error ? exc.message : String(exc)}`);
        return { error: "failed" };
    }
    if (!text) return { error: "empty" };
    return { text: fixOrgNames(text, allOrgs(c.db).map((o) => o.name)), id };
}

const SUFFIXES = ["ning", "dagi", "dan", "lar", "nga", "ni", "ga", "ka", "da", "ki", "i", ""];

export function soundKey(s: string): string {
    return s
        .toLowerCase()
        .replace(/[^a-z]/g, "")
        .replace(/ck/g, "k")
        .replace(/[cq]/g, "k")
        .replace(/gh/g, "g")
        .replace(/th/g, "t")
        .replace(/w/g, "v")
        .replace(/(.)\1+/g, "$1");
}

function distance(a: string, b: string): number {
    const d = Array.from({ length: b.length + 1 }, (_v, j) => j);
    for (let i = 1; i <= a.length; i++) {
        let prev = d[0];
        d[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const cur = d[j];
            d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
            prev = cur;
        }
    }
    return d[b.length];
}

function matchOrg(raw: string, orgs: { name: string; key: string }[]): { name: string; suffix: string } | null {
    const word = raw.toLowerCase().replace(/[^a-z']/g, "");
    let best: { name: string; suffix: string; d: number } | null = null;
    for (const suffix of SUFFIXES) {
        if (!word.endsWith(suffix)) continue;
        const key = soundKey(word.slice(0, word.length - suffix.length));
        if (key.length < 5) continue;
        for (const o of orgs) {
            const d = distance(key, o.key);
            if (d <= (o.key.length >= 7 ? 2 : 1) && (!best || d < best.d || (d === best.d && suffix.length < best.suffix.length))) best = { name: o.name, suffix, d };
        }
    }
    return best && { name: best.name, suffix: best.suffix };
}

export function fixOrgNames(text: string, names: readonly string[]): string {
    const orgs = names.map((name) => ({ name: name.trim(), key: soundKey(name) })).filter((o) => o.key.length >= 6);
    if (!orgs.length) return text;
    const words = text.split(/\s+/).filter(Boolean);
    const out: string[] = [];
    for (let i = 0; i < words.length; i++) {
        const tail = (w: string) => w.match(/[.,!?;:]+$/)?.[0] ?? "";
        const pair = i + 1 < words.length ? matchOrg(words[i] + words[i + 1], orgs) : null;
        if (pair) {
            out.push(pair.name + pair.suffix + tail(words[i + 1]));
            i++;
            continue;
        }
        const one = matchOrg(words[i], orgs);
        out.push(one ? one.name + one.suffix + tail(words[i]) : words[i]);
    }
    return out.join(" ");
}

