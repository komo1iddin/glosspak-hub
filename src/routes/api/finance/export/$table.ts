import { createFileRoute } from "@tanstack/react-router";

import { GET } from "@/api/finance/export/[table]/route";

export const Route = createFileRoute("/api/finance/export/$table")({
    server: {
        handlers: {
            GET: ({ request, params }) => GET(request, { params: Promise.resolve(params) }),
        },
    },
});
