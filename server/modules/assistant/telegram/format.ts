export const CHUNK_LIMIT = 4000;
export const QUOTE_FOLD_LINES = 3;

export const escapeHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const stripFollowups = (s: string): string => s.replace(/\s*<followups>[\s\S]*$/, "");

export function inline(md: string): string {
    const codes: string[] = [];
    let s = md.replace(/`([^`\n]+)`/g, (_m, c: string) => `\u0000${codes.push(c) - 1}\u0000`);
    const links: string[] = [];
    s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, text: string, href: string) => {
        const body = inlineMarks(escapeHtml(text));
        const unix = timeHref(href);
        const html =
            unix !== null
                ? `<tg-time unix="${unix}">${body}</tg-time>`
                : /^https?:\/\//i.test(href)
                  ? `<a href="${escapeHtml(href).replace(/"/g, "&quot;")}">${body}</a>`
                  : body;
        return `\u0001${links.push(html) - 1}\u0001`;
    });
    s = inlineMarks(escapeHtml(s));
    s = s.replace(/\u0001(\d+)\u0001/g, (_m, i: string) => links[Number(i)]);
    return s.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => `<code>${escapeHtml(codes[Number(i)])}</code>`);
}

const TASHKENT_OFFSET_H = 5;
export function timeHref(href: string): number | null {
    const m = href.match(/^time:(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/);
    if (!m) return null;
    const [y, mo, d, h, mi] = [m[1], m[2], m[3], m[4] ?? "0", m[5] ?? "0"].map(Number);
    const ms = Date.UTC(y, mo - 1, d, h - TASHKENT_OFFSET_H, mi);
    const back = new Date(ms + TASHKENT_OFFSET_H * 3600_000);
    return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d ? ms / 1000 : null;
}

function inlineMarks(s: string): string {
    return s
        .replace(/\|\|(?=\S)([^|\n]*?\S)\|\|/g, "<tg-spoiler>$1</tg-spoiler>")
        .replace(/~~(?=\S)([^~\n]*?\S)~~/g, "<s>$1</s>")
        .replace(/\+\+(?=\S)([^+\n]*?\S)\+\+/g, "<u>$1</u>")
        .replace(/\*\*(?=\S)([^*\n]*?\S)\*\*/g, "<b>$1</b>")
        .replace(/__(?=\S)([^_\n]*?\S)__/g, "<b>$1</b>")
        .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, "$1<i>$2</i>")
        .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, "$1<i>$2</i>");
}

const plainCell = (c: string): string =>
    c.trim().replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\*\*|__|`|~~|\+\+/g, "").replace(/(^|\s)[*_](\S)/g, "$1$2").replace(/(\S)[*_](\s|$)/g, "$1$2");

export const isRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
export const isSeparator = (l: string) => /^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{0,}:?\s*\|?\s*$/.test(l);
const cells = (l: string) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(plainCell);
const width = (s: string) => [...s].length;

export function tableText(lines: string[]): string {
    const body = lines.filter((l) => !isSeparator(l)).map(cells);
    const n = Math.max(...body.map((r) => r.length));
    const grid = body.map((r) => Array.from({ length: n }, (_v, i) => r[i] ?? ""));
    const widths = Array.from({ length: n }, (_v, i) => Math.max(...grid.map((r) => width(r[i]))));
    const numeric = Array.from({ length: n }, (_v, i) => grid.slice(1).every((r) => r[i] === "" || /^[-+−]?[\d\s.,]+%?$/.test(r[i])) && grid.length > 1);
    const pad = (s: string, i: number) => (numeric[i] ? " ".repeat(widths[i] - width(s)) + s : s + " ".repeat(widths[i] - width(s)));
    return grid.map((r) => r.map(pad).join("  ").trimEnd()).join("\n");
}

export const NARROW_TABLE = 34;

const isIndex = (header: string, values: string[]) => /^(#|№|n|no\.?)?$/i.test(header.trim()) && values.every((v) => /^\d*\.?$/.test(v));

export function tableBlocks(lines: string[]): string[] {
    const text = tableText(lines);
    if (Math.max(...text.split("\n").map(width)) <= NARROW_TABLE) return [`<pre>${escapeHtml(text)}</pre>`];
    const [head, ...body] = lines.filter((l) => !isSeparator(l)).map(cells);
    if (!head || !body.length) return [`<pre>${escapeHtml(text)}</pre>`];
    const index = isIndex(head[0] ?? "", body.map((r) => r[0] ?? "")) ? 0 : -1;
    const title = index === 0 ? 1 : 0;
    return body.map((row) => {
        const name = `${index === 0 && row[0] ? `${row[0].replace(/\.$/, "")}. ` : ""}${row[title] ?? ""}`;
        const fields = head
            .map((h, i) => [h, row[i] ?? ""] as const)
            .filter(([, v], i) => i !== index && i !== title && v !== "")
            .map(([h, v]) => (h ? `${escapeHtml(h)}: ${escapeHtml(v)}` : escapeHtml(v)));
        return [`<b>${escapeHtml(name)}</b>`, ...fields].join("\n");
    });
}

export function blocks(md: string): string[] {
    const lines = stripFollowups(md).replace(/\r\n/g, "\n").split("\n");
    const out: string[] = [];
    let para: string[] = [];
    const flush = () => {
        if (para.length) out.push(para.join("\n"));
        para = [];
    };
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const fence = line.match(/^\s*```/);
        if (fence) {
            flush();
            const code: string[] = [];
            for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
            out.push(`<pre>${escapeHtml(code.join("\n"))}</pre>`);
            continue;
        }
        if (isRow(line) && i + 1 < lines.length && isSeparator(lines[i + 1])) {
            flush();
            const table: string[] = [];
            for (; i < lines.length && isRow(lines[i]); i++) table.push(lines[i]);
            i--;
            out.push(...tableBlocks(table));
            continue;
        }
        if (!line.trim()) {
            flush();
            continue;
        }
        if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
            flush();
            continue;
        }
        const heading = line.match(/^\s*#{1,6}\s+(.*)$/);
        if (heading) {
            flush();
            out.push(`<b>${inline(heading[1].replace(/\*\*/g, ""))}</b>`);
            continue;
        }
        const quote = line.match(/^\s*>\s?(.*)$/);
        if (quote) {
            flush();
            const q = [quote[1]];
            while (i + 1 < lines.length && /^\s*>/.test(lines[i + 1])) q.push(lines[++i].replace(/^\s*>\s?/, ""));
            out.push(`<blockquote${q.length > QUOTE_FOLD_LINES ? " expandable" : ""}>${q.map(inline).join("\n")}</blockquote>`);
            continue;
        }
        const bullet = line.match(/^(\s*)[-*+]\s+(.*)$/);
        if (bullet) {
            para.push(`${"  ".repeat(Math.min(Math.floor(bullet[1].length / 2), 3))}• ${inline(bullet[2])}`);
            continue;
        }
        para.push(inline(line.trim()));
    }
    flush();
    return out;
}

export const stripTags = (html: string): string => html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

function splitBlock(block: string, limit: number): string[] {
    const pre = block.match(/^<pre>([\s\S]*)<\/pre>$/);
    const pieces: string[] = [];
    let cur = "";
    const room = pre ? limit - 11 : limit;
    for (const line of (pre ? pre[1] : escapeHtml(stripTags(block))).split("\n")) {
        for (let rest = line; ; ) {
            const take = rest.length > room ? rest.slice(0, room) : rest;
            if (cur && cur.length + 1 + take.length > room) {
                pieces.push(cur);
                cur = "";
            }
            cur = cur ? `${cur}\n${take}` : take;
            rest = rest.slice(take.length);
            if (!rest) break;
        }
    }
    if (cur) pieces.push(cur);
    return pre ? pieces.map((p) => `<pre>${p}</pre>`) : pieces;
}

export function toTelegram(md: string, limit = CHUNK_LIMIT): string[] {
    const out: string[] = [];
    let cur = "";
    for (const block of blocks(md).flatMap((b) => (b.length > limit ? splitBlock(b, limit) : [b]))) {
        if (cur && cur.length + 2 + block.length > limit) {
            out.push(cur);
            cur = "";
        }
        cur = cur ? `${cur}\n\n${block}` : block;
    }
    if (cur) out.push(cur);
    return out;
}

export function draftText(md: string, limit = CHUNK_LIMIT): string {
    const text = stripTags(blocks(md).join("\n\n"));
    return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}
