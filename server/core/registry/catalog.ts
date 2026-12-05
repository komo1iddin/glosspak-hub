import "server-only";

import type { ModuleManifest } from "./types";

export type ManifestLoader = () => Promise<ModuleManifest>;

export const CATALOG: Record<string, ManifestLoader | null> = {
    base: async () => (await import("@/server/modules/base")).manifest,
    analytics: async () => (await import("@/server/modules/analytics")).manifest,
    reorder: async () => (await import("@/server/modules/reorder")).manifest,
    finance: async () => (await import("@/server/modules/finance")).manifest,
    assistant: async () => (await import("@/server/modules/assistant")).manifest,
    portal: async () => (await import("@/server/modules/portal")).manifest,
    documents: async () => (await import("@/server/modules/documents")).manifest,
};
