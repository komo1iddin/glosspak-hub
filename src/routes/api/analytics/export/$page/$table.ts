import { createFileRoute } from "@tanstack/react-router";

import { GET } from "@/api/analytics/export/[page]/[table]/route";

export const Route = createFileRoute("/api/analytics/export/$page/$table")({
    server: {
        handlers: {
            GET: ({ request, params }) => GET(request, { params: Promise.resolve(params) }),
        },
    },
});
