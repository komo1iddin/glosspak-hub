import { createFileRoute } from "@tanstack/react-router";

import { GET } from "@/api/meta/route";

export const Route = createFileRoute("/api/meta")({
    server: {
        handlers: {
            GET: () => GET(),
        },
    },
});
