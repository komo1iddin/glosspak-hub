import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/agents/feedback/route";

export const Route = createFileRoute("/api/agents/feedback")({
    server: {
        handlers: {
            POST: ({ request }) => POST(request),
        },
    },
});
