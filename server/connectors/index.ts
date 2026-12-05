import "server-only";

import type { Settings } from "@/server/core/settings";

import { DemoSource } from "./demo";
import { loadMapping, ODataClient, ODataSource } from "./onec";
import type { Source } from "./protocol";

export { DemoSource, GLOSSPAK, MULTIPAK } from "./demo";
export { loadMapping, ODataClient, ODataError, ODataSource } from "./onec";
export type * from "./protocol";

export type SourceName = "odata" | "demo";

export function makeSource(name: SourceName, settings: Settings): Source {
    return name === "demo" ? new DemoSource() : new ODataSource(new ODataClient(settings.odata), loadMapping());
}
