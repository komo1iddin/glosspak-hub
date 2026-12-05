import { isRow, isSeparator, timeHref } from "./format";

export const RICH_LIMIT = 32_000;

const rawCells = (l: string): string[] => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const NUMBER = /^[-+−]?[\d\s.,]+%?$/;

export function toRichMarkdown(md: string): string | null {
    let fence = false;
    const lines = md.replace(/\r\n/g, "\n").split("\n").map((line) => {
        if (/^\s*```/.test(line)) {
            fence = !fence;
            return line;
        }
        if (fence) return line;
        return line
            .split(/(`[^`\n]+`)/)
            .map((part, i) =>
                i % 2
                    ? part
                    : part
                          .replace(/(!?)\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, bang: string, text: string, href: string) => {
                              if (bang) return m;
                              const unix = timeHref(href);
                              if (unix !== null) return `<tg-time unix="${unix}">${text}</tg-time>`;
                              return /^(https?:|mailto:|tel:)/i.test(href) ? m : text;
                          })
                          .replace(/\+\+(?=\S)([^+\n]*?\S)\+\+/g, "<u>$1</u>"),
            )
            .join("");
    });
    const out = layout(lines).join("\n").trim();
    return out && out.length <= RICH_LIMIT ? out : null;
}

type Kind = "blank" | "code" | "para" | "row" | "list" | "quote";

function layout(lines: string[]): string[] {
    let fence = false;
    const kinds: Kind[] = lines.map((l) => {
        if (/^\s*```/.test(l)) {
            fence = !fence;
            return "code";
        }
        if (fence) return "code";
        if (!l.trim()) return "blank";
        if (isRow(l)) return "row";
        if (/^\s*([-*+]|\d+[.)])\s/.test(l)) return "list";
        if (/^\s*>/.test(l)) return "quote";
        return "para";
    });
    const out: string[] = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const kind = kinds[i];
        if (kind === "para") {
            const heading = line.match(/^\s*#{1,6}\s+(.*?)\s*#*\s*$/);
            out.push(heading ? `**${heading[1].replace(/\*\*/g, "")}**` : line);
            continue;
        }
        if (kind === "row" && i + 1 < lines.length && isSeparator(lines[i + 1])) {
            let end = i + 2;
            while (end < lines.length && kinds[end] === "row") end++;
            const body = lines.slice(i + 2, end).map(rawCells);
            const n = rawCells(line).length;
            const numeric = Array.from({ length: n }, (_v, c) => body.length > 0 && body.every((r) => (r[c] ?? "") === "" || NUMBER.test((r[c] ?? "").replace(/\*\*|`/g, ""))));
            out.push(line, `|${numeric.map((num) => (num ? " ---: " : " --- ")).join("|")}|`, ...lines.slice(i + 2, end));
            i = end - 1;
            continue;
        }
        if (kind === "blank") {
            const prev = kinds.slice(0, i).reverse().find((k) => k !== "blank");
            const next = kinds.slice(i + 1).find((k) => k !== "blank");
            if (prev === "para" && next === "para" && out.at(-1) !== "") {
                out.push("", "&nbsp;", "");
                while (i + 1 < lines.length && kinds[i + 1] === "blank") i++;
                continue;
            }
        }
        out.push(line);
    }
    return out;
}
