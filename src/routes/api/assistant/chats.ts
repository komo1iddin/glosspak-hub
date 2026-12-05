import { createFileRoute } from "@tanstack/react-router";

import { GET } from "@/api/assistant/chats/route";

export const Route = createFileRoute("/api/assistant/chats")({
    server: {
        handlers: {
            GET: ({ request }) => GET(request),
        },
    },
});
