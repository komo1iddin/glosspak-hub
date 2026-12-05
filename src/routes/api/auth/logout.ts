import { createFileRoute } from "@tanstack/react-router";

import { POST } from "@/api/auth/logout/route";

export const Route = createFileRoute("/api/auth/logout")({
    server: {
        handlers: {
            POST: () => POST(),
        },
    },
});
