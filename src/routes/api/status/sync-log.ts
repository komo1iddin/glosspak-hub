import { createFileRoute } from "@tanstack/react-router";

import { GET } from "@/api/status/sync-log/route";

export const Route = createFileRoute("/api/status/sync-log")({
    server: {
        handlers: {
            GET: () => GET(),
        },
    },
});
