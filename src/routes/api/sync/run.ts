import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/sync/run/route";

export const Route = createFileRoute("/api/sync/run")({
    server: {
        handlers: {
            POST: () => POST(),
        },
    },
});
