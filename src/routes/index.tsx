import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  component: () => (
    <main>
      <h1>Analytics Hub</h1>
      <p>The web interface is not included in this repository. The server, CLI and HTTP API are.</p>
    </main>
  ),
});
