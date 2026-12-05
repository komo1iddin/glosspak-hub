import { createFileRoute } from "@tanstack/react-router";

import { GET } from "@/api/assistant/files/[id]/route";

export const Route = createFileRoute("/api/assistant/files/$id")({
    server: {
        handlers: {
            GET: ({ request, params }) => GET(request, { params: Promise.resolve(params) }),
        },
    },
});
