import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/assistant/answer/route";

export const Route = createFileRoute("/api/assistant/answer")({
    server: {
        handlers: {
            POST: ({ request }) => POST(request),
        },
    },
});
