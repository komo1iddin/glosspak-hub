import type { Source } from "@/server/connectors/protocol";

import type { IsoDate } from "../dates";
import type { Db } from "../db/connection";
import type { MetricDef } from "../metrics/types";
import type { Settings } from "../settings";
import type { Goods, Orgs } from "../sql";

export type JobKind = "sync" | "calc" | "notify";

export type JobContext = {
    settings: Settings;
    asOf: IsoDate;
    db: Db;
    source?: Source;
    fullHistory: boolean;
    telegram: boolean;
    out?: string;
    errors: string[];
    signal?: AbortSignal;
};

export type Job = {
    name: string;
    run: (ctx: JobContext) => Promise<string[] | void> | string[] | void;
    kind?: JobKind;
    critical?: boolean;
};

export type Contribution = (db: Db) => Record<string, unknown>;

export type EventKind = { kind: string; permission?: string };

export type HubEvent = {
    kind: string;
    key: string;
    text: string;
    actions?: { text: string; data: string }[];
};

export type TelegramActionContext = {
    db: Db;
    session: { login: string; locale: "uz-Cyrl" | "ru"; grants: string[] };
    data: string;
    reportsDir: string;
    reason?: string;
};

export type TelegramActionResult = { ok: boolean; text: string; askReason?: boolean };

export type DigestContext = { db: Db; asOf: IsoDate; locale: "uz-Cyrl" | "ru"; orgs: Orgs; perms: ReadonlySet<string>; scope?: string | null };

export type ToolContext = { db: Db; orgs: Orgs; goods: Goods | null; perms: ReadonlySet<string>; scope?: string | null };

export type AgentView = { kind: "view"; name: string; description: string; columns: Record<string, string>; permission?: string };
export type AgentTool = {
    kind: "tool";
    name: string;
    description: string;
    parameters: Record<string, unknown>;
    run: (ctx: ToolContext, args: Record<string, unknown>) => unknown;
    permission?: string;
};

export type ToolDocument = { kind: "document"; title: string; bytes: Uint8Array; result: Record<string, unknown> };

export type CliArgs = { positional: string[]; options: Record<string, string | boolean> };
export type CliSpec = { values?: string[]; flags?: string[] };
export type CliIo = { out: (line: string) => void };
export type CliCommand = {
    name: string;
    help: string;
    usage?: string;
    spec?: CliSpec;
    run: (args: CliArgs, settings: Settings, io: CliIo) => Promise<number> | number;
};

export type AgentDef = {
    id: string;
    title: string;
    permissions?: string[];
    run: (ctx: AgentContext) => Promise<AgentOutcome>;
    chat?: AgentChatDef;
    brief?: { allowLatin?: readonly string[]; forbidden?: readonly string[]; actions?: readonly string[] };
    present?: (db: Db, text: string, findings: readonly AgentFinding[]) => string;
};

export type AgentChatDef = {
    views: string[];
    tools?: string[];
    dynamic?: (findings: AgentFinding[], db: Db) => { template: string; values: Record<string, string> }[];
};

export type AgentContext = { db: Db; settings: Settings; asOf: IsoDate; trigger: "schedule" | "manual"; runId: number; nextRun: IsoDate | null };

export type AgentFinding = { code: string; ref: string; data: Record<string, unknown> };

export type AgentOutcome =
    | { status: "skipped"; reason: string }
    | {
          status: "ok" | "waiting";
          input: Record<string, unknown>;
          findings: AgentFinding[];
          ref?: { kind: string; id: number };
          notify?: (locale: "uz-Cyrl" | "ru", brief: string | null) => string;
      };

export type ControlResult = { control: string; period: string; hub: number; onec: number; note?: string; reload?: () => void };
export type ControlContext = { db: Db; source: Source; asOf: IsoDate; windowDays: number };
export type ControlCheck = (ctx: ControlContext) => Promise<ControlResult[]>;

export type ModuleManifest = {
    name: string;
    title: string;
    depends?: string[];
    tables?: string[];
    copies?: string[];
    views?: string[];
    viewSql?: () => Record<string, string>;
    jobs?: Job[];
    router?: string;
    meta?: Contribution;
    status?: Contribution;
    digest?: (ctx: DigestContext) => Promise<string[]> | string[];
    events?: { kinds: EventKind[]; list: (ctx: DigestContext) => HubEvent[] };
    telegramActions?: { prefix: string; handle: (ctx: TelegramActionContext) => Promise<TelegramActionResult> };
    cli?: () => CliCommand[];
    agentTools?: () => (AgentView | AgentTool)[];
    agents?: () => AgentDef[];
    permissions?: [name: string, what: string][];
    controls?: ControlCheck[];
    metrics?: () => MetricDef[];
};
