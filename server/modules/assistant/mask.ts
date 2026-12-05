import { customerAlias } from "../../core/customerAlias";

import { customerLink } from "./links";

export const PREFIX = "M-";
export const MIN_NAME_IN_TEXT = 4;

const W = "[\\p{L}\\p{N}_]";
const ALIAS = new RegExp(`${PREFIX}[0-9A-Za-z]+(?:-[0-9a-f]{4})?(?!${W})`, "gu");
const PARTIAL = /M(?:-[0-9A-Za-z]*(?:-[0-9a-f]{0,4})?)?(?=\n?$)/;

const fold = (s: string) => s.toLowerCase().replace(/ß/g, "ss");
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const aliasOf = customerAlias;

export type CustomerRef = readonly [key: string, code: string, name: string];

export class Masker {
    readonly enabled: boolean;
    readonly byName = new Map<string, string>();
    readonly byAlias = new Map<string, readonly [string, string]>();
    private readonly inText: RegExp | null;
    private readonly keep: ReadonlySet<string>;

    constructor(customers: Iterable<CustomerRef>, enabled = true, keep: Iterable<string> = []) {
        this.enabled = enabled;
        this.keep = new Set([...keep].map(fold));
        for (const [key, code, raw] of customers) {
            const name = (raw || "").trim();
            if (!name) continue;
            let alias = aliasOf(code, key);
            if (this.byAlias.has(alias)) alias = `${alias}-${key.replaceAll("-", "").slice(0, 4).toLowerCase()}`;
            this.byAlias.set(alias, [name, key]);
            if (!this.byName.has(fold(name))) this.byName.set(fold(name), alias);
        }
        const names = !enabled ? [] : [...new Set([...this.byAlias.values()].map(([n]) => n).filter((n) => [...n].length >= MIN_NAME_IN_TEXT))].sort(
            (a, b) => [...b].length - [...a].length,
        );
        this.inText = names.length ? new RegExp(`(?<!${W})(${names.map(escape).join("|")})(?!${W})`, "giu") : null;
    }

    value(v: unknown): unknown {
        if (!this.enabled || typeof v !== "string") return v;
        return this.byName.get(fold(v.trim())) ?? v;
    }

    data(obj: unknown): unknown {
        if (Array.isArray(obj)) return obj.map((v) => this.data(v));
        if (obj !== null && typeof obj === "object" && Object.getPrototypeOf(obj) === Object.prototype) {
            return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, this.data(v)]));
        }
        return this.value(obj);
    }

    text(s: string): string {
        if (!this.enabled || !this.inText) return s;
        return s.replace(this.inText, (m: string) => (this.keep.has(fold(m)) ? m : (this.byName.get(fold(m)) ?? m)));
    }

    unmask(s: string, link = false, context = ""): string {
        if (!this.byAlias.size) return s;
        return s.replace(ALIAS, (m: string, offset: number) => {
            const hit = this.byAlias.get(m);
            if (!hit) return m;
            const [nm, key] = hit;
            const before = context + s.slice(0, offset);
            const insideLink = before.lastIndexOf("[") > before.lastIndexOf("]");
            return link && !insideLink ? `[${nm}](${customerLink(key)})` : nm;
        });
    }
}

export class StreamUnmasker {
    private buf = "";
    private context = "";

    constructor(
        private readonly mask: Masker,
        private readonly link = false,
    ) {}

    feed(chunk: string): string {
        this.buf += chunk;
        const m = PARTIAL.exec(this.buf);
        const cut = m ? m.index : this.buf.length;
        const out = this.buf.slice(0, cut);
        this.buf = this.buf.slice(cut);
        return this.open(out);
    }

    flush(): string {
        const out = this.buf;
        this.buf = "";
        return this.open(out);
    }

    private open(raw: string): string {
        const text = this.mask.unmask(raw, this.link, this.context);
        this.context = (this.context + raw).slice(-500);
        return text;
    }
}
