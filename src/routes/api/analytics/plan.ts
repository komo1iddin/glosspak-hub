import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/analytics/plan/route";

export const Route = createFileRoute("/api/analytics/plan")({
    server: {
        handlers: {
            POST: ({ request }) => POST(request),
        },
    },
});
