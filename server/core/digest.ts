import "server-only";

import { catalogueBrief } from "./metrics/brief";
import { catalogue } from "./metrics/query";
import type { DigestContext, ModuleManifest } from "./registry";

export async function collectDigest(modules: readonly ModuleManifest[], ctx: DigestContext, log: (line: string) => void = console.error): Promise<string[][]> {
    const out: string[][] = [];
    for (const m of modules) {
        if (!m.digest) continue;
        try {
            const lines = await m.digest(ctx);
            if (lines.length) out.push(lines);
        } catch (exc) {
            log(`digest ${m.name}: ${exc instanceof Error ? exc.message : String(exc)}`);
        }
    }
    return out;
}

export async function briefSections(modules: readonly ModuleManifest[], ctx: DigestContext, log: (line: string) => void = console.error): Promise<string[][]> {
    const out = ctx.scope != null ? [] : await collectDigest(modules, ctx, log);
    try {
        const lines = catalogueBrief(ctx, catalogue(modules));
        if (lines.length) out.push(lines);
    } catch (exc) {
        log(`digest catalogue: ${exc instanceof Error ? exc.message : String(exc)}`);
    }
    return out;
}
