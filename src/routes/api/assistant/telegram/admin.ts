import { createFileRoute } from "@tanstack/react-router";

import { DELETE, GET, POST, PUT } from "@/api/assistant/telegram/admin/route";

export const Route = createFileRoute("/api/assistant/telegram/admin")({
    server: {
        handlers: {
            GET: () => GET(),
            POST: ({ request }) => POST(request),
            PUT: ({ request }) => PUT(request),
            DELETE: ({ request }) => DELETE(request),
        },
    },
});
