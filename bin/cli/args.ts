import type { CliArgs, CliSpec } from "@/server/core/registry";

export class UsageError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "UsageError";
    }
}

export type Spec = CliSpec;

export function parseArgs(tokens: string[], spec: Spec = {}): CliArgs {
    const values = new Set(spec.values ?? []);
    const flags = new Set(spec.flags ?? []);
    const out: CliArgs = { positional: [], options: {} };
    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (!tok.startsWith("--") || tok === "--") {
            out.positional.push(tok);
            continue;
        }
        const body = tok.slice(2);
        const eq = body.indexOf("=");
        const name = eq < 0 ? body : body.slice(0, eq);
        const inline = eq < 0 ? undefined : body.slice(eq + 1);
        if (flags.has(name)) {
            if (inline !== undefined) throw new UsageError(`--${name} qiymat olmaydi`);
            out.options[name] = true;
        } else if (values.has(name)) {
            const v = inline ?? tokens[++i];
            if (v === undefined) throw new UsageError(`--${name} uchun qiymat kerak`);
            out.options[name] = v;
        } else {
            throw new UsageError(`noma'lum parametr: --${name}`);
        }
    }
    return out;
}

export function opt(args: CliArgs, name: string): string | undefined {
    const v = args.options[name];
    return typeof v === "string" ? v : undefined;
}

export function flag(args: CliArgs, name: string): boolean {
    return args.options[name] === true;
}

export function expect(args: CliArgs, names: string[]): string[] {
    if (args.positional.length < names.length) {
        throw new UsageError(`yetishmayapti: ${names.slice(args.positional.length).join(", ")}`);
    }
    if (args.positional.length > names.length) throw new UsageError(`ortiqcha argument: ${args.positional.slice(names.length).join(" ")}`);
    return args.positional;
}
