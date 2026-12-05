export function ratio(a: number | null | undefined, b: number | null | undefined): number | null {
    return a != null && b ? a / b : null;
}

export function delta(cur: number | null | undefined, prev: number | null | undefined): number | null {
    return cur != null && prev ? (cur - prev) / Math.abs(prev) : null;
}

export function search<T extends object>(rows: T[], q: string | null | undefined, keys: readonly string[] = ["kod", "nomi"]): T[] {
    if (!q) return rows;
    const n = q.trim().toLowerCase();
    return rows.filter((r) =>
        keys.some((k) => String((r as Record<string, unknown>)[k] || "").toLowerCase().includes(n)),
    );
}
