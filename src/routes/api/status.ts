import { createFileRoute } from "@tanstack/react-router";

import { GET } from "@/api/status/route";

export const Route = createFileRoute("/api/status")({
    server: {
        handlers: {
            GET: () => GET(),
        },
    },
});
