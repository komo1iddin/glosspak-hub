import { createFileRoute } from "@tanstack/react-router";

import { GET } from "@/api/reorder/transit/template/route";

export const Route = createFileRoute("/api/reorder/transit/template")({
    server: {
        handlers: {
            GET: () => GET(),
        },
    },
});
