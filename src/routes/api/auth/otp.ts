import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/auth/otp/route";

export const Route = createFileRoute("/api/auth/otp")({
    server: {
        handlers: {
            POST: ({ request }) => POST(request),
        },
    },
});
