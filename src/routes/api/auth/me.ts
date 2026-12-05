import { createFileRoute } from "@tanstack/react-router";

import { GET } from "@/api/auth/me/route";

export const Route = createFileRoute("/api/auth/me")({
    server: {
        handlers: {
            GET: () => GET(),
        },
    },
});
