import { createFileRoute } from "@tanstack/react-router";

import { GET } from "@/api/reorder/report/route";

export const Route = createFileRoute("/api/reorder/report")({
    server: {
        handlers: {
            GET: () => GET(),
        },
    },
});
