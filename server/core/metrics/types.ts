import type { Db } from "@/server/core/db";
import type { Goods, Orgs } from "@/server/core/sql";

export type MetricUnit = "sum" | "count" | "qty" | "ratio" | "days";

export type DimId = "org" | "kategoriya" | "mahsulot" | "mijoz" | "guruh" | "xodim" | "masul" | "bolim";

export type MetricWindow = { from: string; to: string };

export type MetricScope = { orgs: Orgs; goods: Goods | null; perms: ReadonlySet<string>; customersOf?: string | null };

export type MetricContext = MetricWindow & {
    db: Db;
    scope: MetricScope;
    filter: Partial<Record<DimId, string>>;
    by: DimId | null;
};

export type MetricPart = {
    total: number | null;
    rows?: { key: string; name: string | null; value: number | null }[];
};

export type MetricDef = {
    id: string;
    unit: MetricUnit;
    definition: string;
    dims: readonly DimId[];
    additive: boolean;
    pointInTime?: boolean;
    permission?: string | readonly string[];
    ownScope?: boolean;
    compute: (ctx: MetricContext) => MetricPart;
};

export type Compare = "prev" | "yoy";

export type MetricQuery = {
    metric: string;
    by?: DimId | null;
    filter?: Partial<Record<DimId, string>> | null;
    from: string;
    to: string;
    compare?: Compare | null;
    limit?: number | null;
};

export type MetricValue = { value: number | null; prev: number | null; delta: number | null };
export type MetricRow = MetricValue & { key: string; name: string | null; share: number | null };

export type MetricResult = {
    metric: string;
    unit: MetricUnit;
    definition: string;
    window: MetricWindow;
    compareWindow: MetricWindow | null;
    filter: Partial<Record<DimId, string>>;
    by: DimId | null;
    total: MetricValue;
    rows: MetricRow[] | null;
    rowCount: number | null;
};
