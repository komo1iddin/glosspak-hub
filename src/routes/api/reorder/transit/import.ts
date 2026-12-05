import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/reorder/transit/import/route";

export const Route = createFileRoute("/api/reorder/transit/import")({
    server: {
        handlers: {
            POST: ({ request }) => POST(request),
        },
    },
});
