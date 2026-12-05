import "server-only";

import { spawn } from "node:child_process";

import { HubError } from "./errors";

export type Transcript = { text: string; language: string | null };

export interface STT {
    transcribe(audio: Uint8Array, filename: string, language: string, signal?: AbortSignal): Promise<Transcript>;
}

export class STTError extends HubError {
    constructor(message: string) {
        super(message, "stt");
        this.name = "STTError";
    }
}

export const NORMALIZE_FILTER = "highpass=f=80,dynaudnorm=f=150:g=15,loudnorm=I=-16:TP=-1.5";

export function normalizeAudio(audio: Uint8Array, ffmpeg = "ffmpeg", timeoutMs = 30_000): Promise<Uint8Array | null> {
    return new Promise((resolve) => {
        let child;
        try {
            child = spawn(ffmpeg, ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-af", NORMALIZE_FILTER, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", "-f", "wav", "pipe:1"], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
        } catch {
            return resolve(null);
        }
        const chunks: Buffer[] = [];
        const timer = setTimeout(() => child.kill(), timeoutMs);
        child.stdout.on("data", (c: Buffer) => chunks.push(c));
        child.on("error", () => (clearTimeout(timer), resolve(null)));
        child.on("close", (code) => (clearTimeout(timer), resolve(code === 0 && chunks.length ? new Uint8Array(Buffer.concat(chunks)) : null)));
        child.stdin.on("error", () => {});
        child.stdin.end(Buffer.from(audio));
    });
}

type FetchLike = (url: string, init: { method: string; body: FormData; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class WhisperServerSTT implements STT {
    private readonly url: string;
    private readonly fetchFn: FetchLike;
    private readonly timeoutMs: number;
    private readonly normalize: ((audio: Uint8Array) => Promise<Uint8Array | null>) | null;

    constructor(url: string, opts: { fetch?: FetchLike; timeoutMs?: number; normalize?: ((audio: Uint8Array) => Promise<Uint8Array | null>) | null } = {}) {
        this.url = url.replace(/\/+$/, "");
        this.fetchFn = opts.fetch ?? (fetch as unknown as FetchLike);
        this.timeoutMs = opts.timeoutMs ?? 120_000;
        this.normalize = opts.normalize === undefined ? (a) => normalizeAudio(a) : opts.normalize;
    }

    async transcribe(audio: Uint8Array, filename: string, language: string, signal?: AbortSignal): Promise<Transcript> {
        const wav = this.normalize ? await this.normalize(audio) : null;
        const form = new FormData();
        form.set("file", new Blob([new Uint8Array(wav ?? audio)]), wav ? filename.replace(/\.[^.]+$/, "") + ".wav" : filename);
        form.set("response_format", "json");
        form.set("no_timestamps", "true");
        form.set("language", language);
        form.set("temperature", "0");
        const timeout = AbortSignal.timeout(this.timeoutMs);
        let resp;
        try {
            resp = await this.fetchFn(`${this.url}/inference`, { method: "POST", body: form, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
        } catch (exc) {
            throw new STTError(`whisper-server'ga ulanib bo'lmadi (${this.url}): ${exc instanceof Error ? exc.name : "xato"}`);
        }
        if (!resp.ok) throw new STTError(`whisper-server ${resp.status}`);
        const body = (await resp.json().catch(() => null)) as { text?: unknown; language?: unknown } | null;
        if (!body || typeof body.text !== "string") throw new STTError("whisper-server javobi noto'g'ri");
        return { text: body.text.replace(/\s+/g, " ").trim(), language: typeof body.language === "string" ? body.language : null };
    }
}

export async function sttReachable(url: string, timeoutMs = 1500, fetchFn: typeof fetch = fetch): Promise<boolean> {
    try {
        await fetchFn(url, { method: "GET", signal: AbortSignal.timeout(timeoutMs) });
        return true;
    } catch {
        return false;
    }
}

export class FakeSTT implements STT {
    readonly calls: { filename: string; size: number; language: string }[] = [];
    private readonly texts: (string | Error)[];

    constructor(texts: Iterable<string | Error>) {
        this.texts = [...texts];
    }

    async transcribe(audio: Uint8Array, filename: string, language: string): Promise<Transcript> {
        this.calls.push({ filename, size: audio.length, language });
        const next = this.texts.shift();
        if (next === undefined || next instanceof Error) throw next ?? new STTError("FakeSTT: ssenariy tugadi");
        return { text: next, language };
    }
}
