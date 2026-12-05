import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/assistant/key/test/route";

export const Route = createFileRoute("/api/assistant/key/test")({
    server: {
        handlers: {
            POST: ({ request }) => POST(request),
        },
    },
});
