import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/sync/cancel/route";

export const Route = createFileRoute("/api/sync/cancel")({
    server: {
        handlers: {
            POST: () => POST(),
        },
    },
});
