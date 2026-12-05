import "server-only";

import type { Locale } from "@/server/core/auth";
import type { Db } from "@/server/core/db";
import { translator } from "@/server/core/i18n";
import type { Col, ColKind } from "@/server/core/xlsx";

import { categorySales, customerList, planPage, productAbc, productTops, productTrend, stockList } from "./api";
import { employeeList } from "./apiCards";
import { salesBreakdownWithDropped } from "./queries/dropped";
import { CUSTOMER_STATUS_LEGACY, CUSTOMER_STATUSES, type CustomerStatus } from "./customerStatus";
import type { Dim } from "./cube";
import type { Drill, Filters } from "./filters";
import { categoryProducts, salesExplore } from "./queries/explore";
import { stockAll } from "./queries/stockRows";

type Spec = [key: string, header: string, kind: ColKind];

const SALES_TAIL: Spec[] = [
    ["sales", "sales", "money"], ["share", "share", "pct"], ["prevSales", "prevSales", "money"], ["diff", "farq", "money"],
    ["delta", "delta", "pct"], ["profit", "profit", "money"], ["margin", "margin", "pct"],
];

const STOCK: Spec[] = [["kategoriya", "kategoriya", "text"], ["kod", "kod", "text"], ["nomi", "nomi", "text"], ["ostatka", "ostatka", "int"]];

export const TABLES: Record<string, Record<string, Spec[]>> = {
    categories: {
        categories: [
            ["kategoriya", "kategoriya", "text"], ["products", "products", "int"], ["sold", "sold", "int"], ["sales", "sales", "money"],
            ["share", "share", "pct"], ["profit", "profit", "money"], ["margin", "margin", "pct"], ["prevSales", "prevSales", "money"],
            ["delta", "delta", "pct"], ["stockValue", "stockValue", "money"], ["stockMonths", "stockMonths", "dec"],
        ],
        products: [
            ["sinf", "sinf", "text"], ["kod", "kod", "text"], ["nomi", "nomi", "text"], ["sales", "periodSales", "money"],
            ["prevSales", "prevSales", "money"], ["delta", "delta", "pct"], ["summa", "sales3", "money"], ["foyda", "profit3", "money"],
            ["marja", "margin3", "pct"], ["ostatka", "ostatka", "int"], ["zaxiraOy", "stockMonths", "dec"], ["ostatkaQiymati", "stockValue", "money"],
        ],
    },
    sales: {
        kategoriya: [["name", "kategoriya", "text"], ...SALES_TAIL],
        mahsulot: [["key", "kod", "text"], ["name", "nomi", "text"], ["group", "kategoriya", "text"], ["qty", "qty", "int"], ...SALES_TAIL],
        mijoz: [["name", "mijoz", "text"], ["group", "guruh", "text"], ...SALES_TAIL],
        xodim: [["name", "xodim", "text"], ...SALES_TAIL],
        guruh: [["name", "guruh", "text"], ...SALES_TAIL],
        bolim: [["name", "bolim", "text"], ...SALES_TAIL],
    },
    products: {
        abc: [
            ["sinf", "sinf", "text"], ["kategoriya", "kategoriya", "text"], ["kod", "kod", "text"], ["nomi", "nomi", "text"],
            ["summa", "sales", "money"], ["ulush", "share", "pct"], ["kumulyativ", "kumulyativ", "pct"], ["foyda", "profit", "money"],
            ["marja", "margin", "pct"], ["ostatka", "ostatka", "int"], ["zaxiraOy", "stockMonths", "dec"],
        ],
        trend: [
            ["kategoriya", "kategoriya", "text"], ["kod", "kod", "text"], ["nomi", "nomi", "text"], ["birinchi", "birinchi", "money"],
            ["oxirgi", "oxirgi", "money"], ["farq", "farq", "money"], ["ozgarish", "delta", "pct"],
        ],
        low_margin: [
            ["kategoriya", "kategoriya", "text"], ["kod", "kod", "text"], ["nomi", "nomi", "text"], ["summa", "sales", "money"],
            ["foyda", "profit", "money"], ["marja", "margin", "pct"],
        ],
    },
    stock: {
        out_of_stock: [...STOCK, ["oylikRasxod", "oylikRasxod", "int"], ["oylikSumma", "oylikSumma", "money"]],
        dead: [...STOCK, ["ostatkaQiymati", "qiymat", "money"]],
        excess: [...STOCK, ["oylikRasxod", "oylikRasxod", "int"], ["zaxiraOy", "stockMonths", "dec"], ["ostatkaQiymati", "qiymat", "money"]],
        negative: [...STOCK, ["oylikRasxod", "oylikRasxod", "int"]],
        all: [
            ["kategoriya", "kategoriya", "text"], ["kod", "kod", "text"], ["nomi", "nomi", "text"], ["sinf", "sinf", "text"],
            ["ostatka", "ostatka", "int"], ["ostatkaQiymati", "qiymat", "money"], ["oylikRasxod", "oylikRasxod", "int"],
            ["oylikSumma", "oylikSumma", "money"], ["zaxiraOy", "stockMonths", "dec"], ["holat", "holat", "text"],
        ],
    },
    customers: {
        rows: [
            ["nomi", "mijoz", "text"], ["guruh", "guruh", "text"], ["status", "holat", "text"], ["sales", "sales", "money"],
            ["share", "share", "pct"], ["profit", "profit", "money"], ["margin", "margin", "pct"], ["last3", "last3", "money"],
            ["prev3", "prev3", "money"], ["trend", "delta", "pct"], ["first", "first", "text"], ["last", "last", "text"],
            ["months", "months", "int"],
        ],
    },
    employees: {
        rows: [
            ["nomi", "xodim", "text"], ["sotuv", "sales", "money"], ["ulush", "share", "pct"], ["oldingi", "prevSales", "money"],
            ["ozgarish", "delta", "pct"], ["foyda", "profit", "money"], ["marja", "margin", "pct"], ["mijozlar", "mijozlar", "int"],
            ["mahsulotlar", "mahsulotlar", "int"],
        ],
        customers: [
            ["name", "mijoz", "text"], ["sales", "sales", "money"], ["share", "share", "pct"], ["prevSales", "prevSales", "money"],
            ["delta", "delta", "pct"], ["profit", "profit", "money"], ["margin", "margin", "pct"],
        ],
    },
    customer: {
        products: [
            ["key", "kod", "text"], ["name", "nomi", "text"], ["sales", "sales", "money"], ["share", "share", "pct"],
            ["prevSales", "prevSales", "money"], ["delta", "delta", "pct"], ["profit", "profit", "money"], ["margin", "margin", "pct"],
        ],
    },
    plan: {
        months: [
            ["oy", "oy", "text"], ["reja", "reja", "money"], ["fakt", "fakt", "money"], ["farq", "farq", "money"],
            ["bajarildi", "bajarildi", "pct"], ["holat", "holat", "text"], ["prognoz", "prognoz", "money"],
            ["prognozBajarish", "prognozBajarish", "pct"],
        ],
    },
};

const SHEET: Record<string, string> = {
    "stock/all": "stock_all",
    "categories/products": "categoryProducts", "products/abc": "abc", "products/trend": "trend", "products/low_margin": "low_margin", "customers/rows": "customers",
    "employees/rows": "employees", "employees/customers": "employeeCustomers", "customer/products": "customerProducts", "plan/months": "plan",
};

export type ExportParams = {
    kategoriya?: string | null;
    q?: string | null;
    status?: string | null;
    drill?: Drill;
    view?: string | null;
    xodim?: string | null;
    asos?: string | null;
    mijoz?: string | null;
    yil?: string | null;
    sinf?: string | null;
};

const STOCK_TABLE = { out_of_stock: "outOfStock", dead: "dead", excess: "excess", negative: "negative" } as const;

export function statusParam(v: string | null | undefined): CustomerStatus | null {
    if (!v) return null;
    if ((CUSTOMER_STATUSES as readonly string[]).includes(v)) return v as CustomerStatus;
    return CUSTOMER_STATUSES.find((s) => CUSTOMER_STATUS_LEGACY[s] === v) ?? null;
}

function sellerDrill(d: Drill | undefined): Drill {
    if (!d?.xodim) return d ?? {};
    const { xodim, ...rest } = d;
    return { ...rest, masul: xodim };
}

function data(db: Db, f: Filters, page: string, table: string, p: ExportParams): Record<string, unknown>[] {
    const basis = p.asos === "xodim" ? "xodim" : "masul";
    const opts = { kategoriya: p.kategoriya || null, q: p.q || null };
    switch (page) {
        case "categories":
            if (table === "products") return opts.kategoriya ? (categoryProducts(db, f, opts.kategoriya) ?? []) : [];
            return categorySales(db, f, opts).categories;
        case "sales":
            return salesExplore(db, f, (table === "xodim" ? "masul" : table) as Dim, { drill: { ...sellerDrill(p.drill), kategoriya: p.drill?.kategoriya ?? opts.kategoriya }, view: p.view, q: opts.q }).rows;
        case "products":
            if (table === "abc") return productAbc(db, f, opts).abc;
            if (table === "trend") return productTrend(db, f, opts).trend;
            return productTops(db, f, opts).lowMargin;
        case "stock": {
            const list = table === "all" ? null : STOCK_TABLE[table as keyof typeof STOCK_TABLE];
            if (list && !p.sinf) return stockList(db, f, list, opts);
            return stockAll(db, f, opts).rows.filter((r) => (!list || r.lists.includes(list)) && (!p.sinf || r.sinf === p.sinf));
        }
        case "employees":
            if (table === "customers") return p.xodim ? salesBreakdownWithDropped(db, f, "mijoz", { [basis]: p.xodim }).rows : [];
            return employeeList(db, f, basis).rows;
        case "customer":
            return p.mijoz ? salesBreakdownWithDropped(db, f, "mahsulot", { mijoz: p.mijoz }).rows : [];
        case "plan":
            return planPage(db, { orgs: f.orgs }, { canEdit: false, year: Number(p.yil) || null }).rows as unknown as Record<string, unknown>[];
        default: {
            const rows = customerList(db, { orgs: f.orgs, goods: f.goods }, { drill: { kategoriya: opts.kategoriya, masul: p.xodim || null }, status: statusParam(p.status), q: opts.q }).rows;
            return p.status === "active" ? rows.filter((r) => r.status !== "YOQOLGAN") : rows;
        }
    }
}

export type ExportTable = { stem: string; title: string; cols: Col[]; rows: Record<string, unknown>[] };

export function exportTable(db: Db, locale: Locale, page: string, table: string, f: Filters, p: ExportParams = {}): ExportTable | null {
    const spec = Object.hasOwn(TABLES, page) && Object.hasOwn(TABLES[page], table) ? TABLES[page][table] : null;
    if (!spec) return null;
    const t = translator(locale, { compare: f.compare });
    let rows = data(db, f, page, table, p);
    if (page === "customers") rows = rows.map((r) => ({ ...r, status: t(`modules.analytics.status.${String(r.status)}`) }));
    if (page === "plan") rows = rows.map((r) => ({ ...r, holat: t(`modules.analytics.planStatus.${String(r.holat)}`) }));
    if (page === "stock" && table === "all") {
        rows = rows.map((r) => ({ ...r, holat: (r.lists as string[]).map((l) => t(`modules.analytics.stockList.${l}`)).join(", ") }));
    }
    return {
        stem: `${page}_${table}`,
        title: t(`modules.analytics.export.sheet.${page === "sales" ? `sales_${table}` : (SHEET[`${page}/${table}`] ?? table)}`),
        cols: spec.map(([key, header, kind]) => [key, t(`modules.analytics.export.col.${header}`), kind]),
        rows,
    };
}
