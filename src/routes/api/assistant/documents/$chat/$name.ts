import { createFileRoute } from "@tanstack/react-router";

import { GET } from "@/api/assistant/documents/[chat]/[name]/route";

export const Route = createFileRoute("/api/assistant/documents/$chat/$name")({
    server: {
        handlers: {
            GET: ({ request, params }) => GET(request, { params: Promise.resolve(params) }),
        },
    },
});
