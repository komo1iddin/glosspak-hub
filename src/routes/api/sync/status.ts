import { createFileRoute } from "@tanstack/react-router";

import { GET } from "@/api/sync/status/route";

export const Route = createFileRoute("/api/sync/status")({
    server: {
        handlers: {
            GET: () => GET(),
        },
    },
});
