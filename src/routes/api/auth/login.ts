import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/auth/login/route";

export const Route = createFileRoute("/api/auth/login")({
    server: {
        handlers: {
            POST: ({ request }) => POST(request),
        },
    },
});
