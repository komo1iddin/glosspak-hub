import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/auth/locale/route";

export const Route = createFileRoute("/api/auth/locale")({
    server: {
        handlers: {
            POST: ({ request }) => POST(request),
        },
    },
});
