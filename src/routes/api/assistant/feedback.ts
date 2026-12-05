import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/assistant/feedback/route";

export const Route = createFileRoute("/api/assistant/feedback")({
    server: {
        handlers: {
            POST: ({ request }) => POST(request),
        },
    },
});
