import "server-only";

export type Folders = Map<string, [name: string, parent: string]>;

export function folderPath(key: string, folders: Folders): string[] {
    const names: string[] = [];
    let k = key;
    while (folders.has(k) && names.length < 20) {
        const [name, parent] = folders.get(k)!;
        names.push(name);
        k = parent;
    }
    return names;
}

export function splitCategory(category: string, folders: string[], split: Record<string, Record<string, string>>): string {
    const rules = split[category] ?? {};
    const hit = folders.find((f) => Object.hasOwn(rules, f));
    return hit === undefined ? category : rules[hit];
}
