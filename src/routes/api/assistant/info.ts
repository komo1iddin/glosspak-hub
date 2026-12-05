import { createFileRoute } from "@tanstack/react-router";

import { GET } from "@/api/assistant/info/route";

export const Route = createFileRoute("/api/assistant/info")({
    server: {
        handlers: {
            GET: () => GET(),
        },
    },
});
