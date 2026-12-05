import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/portal")({
  component: () => <p>The web interface is not included in this repository.</p>,
});
