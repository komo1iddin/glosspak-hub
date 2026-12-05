import { createFileRoute } from "@tanstack/react-router";

import { GET } from "@/api/reorder/export/route";

export const Route = createFileRoute("/api/reorder/export")({
    server: {
        handlers: {
            GET: ({ request }) => GET(request),
        },
    },
});
