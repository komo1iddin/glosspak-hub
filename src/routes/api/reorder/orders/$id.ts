import { createFileRoute } from "@tanstack/react-router";

import { GET, POST } from "@/api/reorder/orders/[id]/route";

export const Route = createFileRoute("/api/reorder/orders/$id")({
    server: {
        handlers: {
            GET: ({ request, params }) => GET(request, { params: Promise.resolve(params) }),
            POST: ({ request, params }) => POST(request, { params: Promise.resolve(params) }),
        },
    },
});
