import { createFileRoute } from "@tanstack/react-router";

import { DELETE, GET, PUT } from "@/api/assistant/key/route";

export const Route = createFileRoute("/api/assistant/key")({
    server: {
        handlers: {
            GET: () => GET(),
            PUT: ({ request }) => PUT(request),
            DELETE: () => DELETE(),
        },
    },
});
