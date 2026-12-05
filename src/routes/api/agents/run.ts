import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/agents/run/route";

export const Route = createFileRoute("/api/agents/run")({
    server: {
        handlers: {
            POST: ({ request }) => POST(request),
        },
    },
});
