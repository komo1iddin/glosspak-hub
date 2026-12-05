import "server-only";

import { errorMessage, HubError } from "@/server/core/errors";
import { loadYaml, readCsv } from "@/server/core/settings";

import { parseProfile, type SupplyProfile } from "./profile";
import {
    parseInTransit,
    parseIranCategories,
    parseIranProducts,
    parseReorderRules,
    type InTransitItem,
    type IranProduct,
    type ReorderRules,
} from "./rules";

export function config<T>(what: string, fn: () => T): T {
    try {
        return fn();
    } catch (exc) {
        if (exc instanceof HubError) throw exc;
        throw new HubError(`${what}: ${errorMessage(exc)}`, "config");
    }
}

export function loadRules(): ReorderRules {
    return config("config/modules/reorder.yaml", () => parseReorderRules(loadYaml("modules/reorder.yaml")));
}

export function loadProfile(rules: ReorderRules = loadRules()): SupplyProfile {
    return config("config/modules/reorder.yaml", () => parseProfile(loadYaml("modules/reorder.yaml"), rules));
}

export function loadIranCategories(): string[] {
    return config("config/modules/reorder.yaml", () => parseIranCategories(loadYaml("modules/reorder.yaml")));
}

export function loadIranProducts(): IranProduct[] {
    return config("iran_products.csv", () => parseIranProducts(readCsv("modules/reorder/iran_products.csv")));
}

export function loadInTransit(): InTransitItem[] {
    return config("in_transit.csv", () => parseInTransit(readCsv("modules/reorder/in_transit.csv")));
}
