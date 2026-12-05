import { createFileRoute } from "@tanstack/react-router";

import { GET, PATCH, DELETE } from "@/api/assistant/chats/[id]/route";

export const Route = createFileRoute("/api/assistant/chats/$id")({
    server: {
        handlers: {
            GET: ({ request, params }) => GET(request, { params: Promise.resolve(params) }),
            PATCH: ({ request, params }) => PATCH(request, { params: Promise.resolve(params) }),
            DELETE: ({ request, params }) => DELETE(request, { params: Promise.resolve(params) }),
        },
    },
});
