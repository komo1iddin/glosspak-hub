import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/assistant/files/route";

export const Route = createFileRoute("/api/assistant/files")({
    server: {
        handlers: {
            POST: ({ request }) => POST(request),
        },
    },
});
