import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/agents/pick/route";

export const Route = createFileRoute("/api/agents/pick")({
    server: {
        handlers: {
            POST: ({ request }) => POST(request),
        },
    },
});
