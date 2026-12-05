import "server-only";

import { loadModuleConfig } from "@/server/core/settings";

import { parseAnalyticsRules, parseDailyRules, type AnalyticsRules, type DailyRules } from "./rules";

export function loadAnalytics(): AnalyticsRules {
    return parseAnalyticsRules(loadModuleConfig("analytics"));
}

export function loadDailyRules(): DailyRules {
    return parseDailyRules(loadModuleConfig("analytics"));
}
