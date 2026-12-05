export const LINKS = {
    product: "/tovarlar/mahsulotlar/{kod}",
    category: "/tovarlar/kategoriyalar/{kategoriya}",
    customer: "/mijozlar/{mijoz_key}",
    employee: "/sotuv/xodimlar/{xodim_key}",
    koala: "/taminot",
} as const;

export type LinkKind = keyof typeof LINKS;

export function link(kind: LinkKind, value = ""): string {
    return LINKS[kind].replace(/\{[a-z_]+\}/, encodeURIComponent(value));
}

export const customerLink = (key: string): string => link("customer", key);

export function linksSection(): string {
    return [
        "# Links",
        "Link hub pages as Markdown links when you name them, using exactly these paths (put the value in place of",
        "the {...} part, URL-encoded: a space is %20). Do not link anything outside the hub.",
        `- product: ${LINKS.product}`,
        `- category: ${LINKS.category}`,
        `- customer: ${LINKS.customer} (customer aliases are linked by the hub itself - just write the alias)`,
        `- employee: ${LINKS.employee}`,
        `- the Koala order plan: ${LINKS.koala}`,
    ].join("\n");
}

export function isHubLink(href: string): boolean {
    return href.startsWith("/") && !href.startsWith("//");
}
