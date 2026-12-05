import { createFileRoute } from "@tanstack/react-router";

import { DELETE, GET, PATCH, POST, PUT } from "@/api/[...rest]/route";

export const Route = createFileRoute("/api/$")({
    server: {
        handlers: {
            DELETE: () => DELETE(),
            GET: () => GET(),
            PATCH: () => PATCH(),
            POST: () => POST(),
            PUT: () => PUT(),
        },
    },
});
