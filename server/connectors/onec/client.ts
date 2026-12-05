import "server-only";

import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

import { errorMessage, HubError } from "@/server/core/errors";
import type { ODataSettings } from "@/server/core/settings";

const SAFE_PATH = "/()=',$:";
const SAFE_QUERY = "$,'()=:";
const UNRESERVED = /[A-Za-z0-9_.\-~]/;

export class ODataError extends HubError {
    readonly status: number | null;
    readonly url: string | null;

    constructor(message: string, status: number | null = null, url: string | null = null) {
        super(message, "odata");
        this.name = "ODataError";
        this.status = status;
        this.url = url;
    }
}

export type HttpResponse = { status: number; text: string; url: string };
export type HttpGet = (
    url: string,
    opts: { timeoutMs: number; verifySsl: boolean; user: string; password: string },
) => Promise<HttpResponse>;

export function pyQuote(s: string, safe: string): string {
    let out = "";
    for (const ch of s) {
        if (UNRESERVED.test(ch) || safe.includes(ch)) out += ch;
        else for (const b of Buffer.from(ch, "utf8")) out += "%" + b.toString(16).toUpperCase().padStart(2, "0");
    }
    return out;
}

type Target = { protocol: "http:" | "https:"; hostname: string; port: string; path: string; origin: string };

export function splitTarget(raw: string): Target {
    const m = /^(https?):\/\/([^/?#]+)([^#]*)/i.exec(raw);
    if (!m) throw new Error(`URL http(s) bo'lishi kerak: ${raw}`);
    const u = new URL(`${m[1]}://${m[2]}`);
    const protocol = u.protocol as Target["protocol"];
    return { protocol, hostname: u.hostname, port: u.port, path: m[3] || "/", origin: u.origin };
}

const defaultPort = (t: Target) => t.port || (t.protocol === "https:" ? "443" : "80");

export function stripAuth(from: Target, to: Target): boolean {
    if (from.hostname !== to.hostname) return true;
    const upgrade = from.protocol === "http:" && to.protocol === "https:" && defaultPort(from) === "80" && defaultPort(to) === "443";
    if (upgrade) return false;
    return from.protocol !== to.protocol || defaultPort(from) !== defaultPort(to);
}

function resolveLocation(location: string, base: Target): string {
    if (/^https?:\/\//i.test(location)) return location;
    if (location.startsWith("//")) return `${base.protocol}${location}`;
    if (location.startsWith("/")) return `${base.origin}${location}`;
    const dir = base.path.split("?")[0].replace(/[^/]*$/, "");
    return `${base.origin}${dir}${location}`;
}

export const nodeHttpGet: HttpGet = (url, opts) =>
    new Promise<HttpResponse>((resolvePromise, reject) => {
        const go = (raw: string, hops: number, withAuth: boolean) => {
            const t = splitTarget(raw);
            const headers: Record<string, string> = { Accept: "application/json" };
            if (withAuth) headers.Authorization = "Basic " + Buffer.from(`${opts.user}:${opts.password}`).toString("base64");
            const req = (t.protocol === "https:" ? httpsRequest : httpRequest)(
                {
                    protocol: t.protocol,
                    hostname: t.hostname,
                    port: t.port || undefined,
                    path: t.path,
                    method: "GET",
                    headers,
                    timeout: opts.timeoutMs,
                    rejectUnauthorized: opts.verifySsl,
                },
                (res) => {
                    const status = res.statusCode ?? 0;
                    if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && hops < 5) {
                        res.resume();
                        try {
                            const next = resolveLocation(res.headers.location, t);
                            go(next, hops + 1, withAuth && !stripAuth(t, splitTarget(next)));
                        } catch (exc) {
                            reject(exc);
                        }
                        return;
                    }
                    const chunks: Buffer[] = [];
                    res.on("data", (c: Buffer) => chunks.push(c));
                    res.on("end", () => resolvePromise({ status, text: Buffer.concat(chunks).toString("utf8"), url: raw }));
                    res.on("error", reject);
                },
            );
            req.on("timeout", () => req.destroy(new Error(`vaqt tugadi (${opts.timeoutMs / 1000} s)`)));
            req.on("error", reject);
            req.end();
        };
        try {
            go(url, 0, true);
        } catch (exc) {
            reject(exc);
        }
    });

type IterOptions = { filter?: string | null; select?: string[] | null; pageSize?: number | null; orderBy?: string | null };

export class ODataClient {
    readonly s: ODataSettings;
    private readonly http: HttpGet;
    private readonly sleep: (ms: number) => Promise<void>;

    constructor(settings: ODataSettings, http: HttpGet = nodeHttpGet, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {
        if (!settings.baseUrl) throw new ODataError("ODATA_BASE_URL bo'sh. .env faylini to'ldiring.");
        this.s = settings;
        this.http = http;
        this.sleep = sleep;
    }

    url(path: string): string {
        return `${this.s.baseUrl}/${pyQuote(path, SAFE_PATH)}`;
    }

    private async get(path: string, params?: Record<string, string | number>, retries = 3): Promise<HttpResponse> {
        let url = this.url(path);
        if (params) {
            const q = Object.entries(params)
                .map(([k, v]) => `${pyQuote(k, SAFE_QUERY)}=${pyQuote(String(v), SAFE_QUERY)}`)
                .join("&");
            url = `${url}?${q}`;
        }
        let lastExc: unknown = null;
        for (let attempt = 1; attempt <= retries; attempt++) {
            let resp: HttpResponse;
            try {
                resp = await this.http(url, {
                    timeoutMs: this.s.timeoutSec * 1000,
                    verifySsl: this.s.verifySsl,
                    user: this.s.user,
                    password: this.s.password,
                });
            } catch (exc) {
                lastExc = exc;
                console.warn(`OData so'rov xatosi (${attempt}/${retries}): ${errorMessage(exc)}`);
                await this.sleep(Math.min(2 ** attempt, 10) * 1000);
                continue;
            }
            if (resp.status >= 500 && attempt < retries) {
                console.warn(`1C ${resp.status} qaytardi (${attempt}/${retries}), qayta urinish`);
                await this.sleep(Math.min(2 ** attempt, 10) * 1000);
                continue;
            }
            if (resp.status >= 400) throw new ODataError(errorText(resp), resp.status, resp.url);
            return resp;
        }
        throw new ODataError(`1C bilan bog'lanib bo'lmadi: ${errorMessage(lastExc)}`, null, url);
    }

    async metadata(): Promise<string> {
        return (await this.get("$metadata")).text;
    }

    async entitySets(): Promise<string[]> {
        const xml = await this.metadata();
        const names = new Set([...xml.matchAll(/<EntitySet[^>]*\sName="([^"]+)"/g)].map((m) => m[1]));
        return [...names].sort();
    }

    async *iterRows(path: string, opts: IterOptions = {}): AsyncGenerator<Record<string, unknown>> {
        const size = opts.pageSize || this.s.pageSize;
        let skip = 0;
        while (true) {
            const params: Record<string, string | number> = { $format: "json", $top: size, $skip: skip };
            if (opts.orderBy) params.$orderby = opts.orderBy;
            if (opts.filter) params.$filter = opts.filter;
            if (opts.select) params.$select = opts.select.join(",");
            const resp = await this.get(path, params);
            let payload: { value?: unknown };
            try {
                payload = JSON.parse(resp.text) as { value?: unknown };
            } catch {
                throw new ODataError(`1C javobi JSON emas: ${resp.text.slice(0, 200)}`, resp.status, resp.url);
            }
            if (payload.value !== undefined && !Array.isArray(payload.value)) throw new ODataError("1C javobida 'value' ro'yxat emas", resp.status, resp.url);
            const rows = (payload.value ?? []) as Record<string, unknown>[];
            yield* rows;
            if (rows.length < size) return;
            skip += size;
        }
    }

    async getAll(path: string, opts: IterOptions = {}): Promise<Record<string, unknown>[]> {
        const out: Record<string, unknown>[] = [];
        for await (const r of this.iterRows(path, opts)) out.push(r);
        return out;
    }
}

type Rec = Record<string, unknown>;

function exceptionChain(ex: unknown): string[] {
    const out: string[] = [];
    for (let e = ex as Rec | undefined; e && typeof e === "object" && out.length < 5; e = e.inner as Rec | undefined) {
        if (typeof e.descr === "string" && e.descr.trim()) out.push(e.descr.trim());
    }
    return out;
}

function connectionHint(text: string): string | null {
    const addr = /server_addr=tcp:\/\/([^\s;]+)/.exec(text)?.[1];
    if (!addr) return null;
    if (/\b10061\b/.test(text)) return `1C serveri ${addr} ulanishni rad etdi: 1C server agenti ishlamayotgan bo'lishi mumkin. 1C administratoriga ayting.`;
    if (/\b10060\b/.test(text)) return `1C serveri ${addr} javob bermadi: server yoki tarmoq ishlamayotgan bo'lishi mumkin. 1C administratoriga ayting.`;
    return null;
}

function errorText(resp: HttpResponse): string {
    const head = `1C OData xatosi ${resp.status}`;
    const text = resp.text.replace(/^﻿/, "");
    let parts: string[] = [];
    try {
        const json = JSON.parse(text) as Rec;
        const err = (json["odata.error"] ?? {}) as Rec;
        const msg = ((err.message ?? {}) as Rec).value || err.code;
        parts = msg ? [String(msg)] : exceptionChain(json.exception);
    } catch {
        if (/<html/i.test(text)) parts = [text.replace(/<title>[\s\S]*?<\/title>|<h2>[\s\S]*?<\/h2>/gi, "").replace(/<[^>]+>/g, " ")];
    }
    const body = (parts.length ? parts.join(": ") : text).replace(/\s+/g, " ").trim();
    const hint = connectionHint(body);
    if (hint) return `${head}: ${hint}`;
    return `${head}: ${body.length > 300 ? `${body.slice(0, 300)}…` : body}`;
}
