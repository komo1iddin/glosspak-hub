import { createFileRoute } from "@tanstack/react-router";

import { DELETE, GET, POST, PUT } from "@/api/assistant/telegram/route";

export const Route = createFileRoute("/api/assistant/telegram")({
    server: {
        handlers: {
            GET: () => GET(),
            POST: () => POST(),
            PUT: ({ request }) => PUT(request),
            DELETE: () => DELETE(),
        },
    },
});
