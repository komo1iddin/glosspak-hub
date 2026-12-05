import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/assistant/ask/route";

export const Route = createFileRoute("/api/assistant/ask")({
    server: {
        handlers: {
            POST: ({ request }) => POST(request),
        },
    },
});
