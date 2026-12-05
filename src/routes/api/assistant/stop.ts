import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/assistant/stop/route";

export const Route = createFileRoute("/api/assistant/stop")({
    server: {
        handlers: {
            POST: ({ request }) => POST(request),
        },
    },
});
