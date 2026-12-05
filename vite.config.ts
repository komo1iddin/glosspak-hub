import { fileURLToPath } from "node:url";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
    server: { port: Number(process.env.PORT) || 3200, strictPort: true, allowedHosts: [".trycloudflare.com"] },
    resolve: {
        alias: [
            { find: /^@\/server(?=\/|$)/, replacement: at("./server") },
            { find: /^@\/bin(?=\/|$)/, replacement: at("./bin") },
            { find: /^@\//, replacement: `${at("./src")}/` },
            { find: /^server-only$/, replacement: at("./src/lib/server-only.ts") },
        ],
    },
    optimizeDeps: {
        include: [
            "react",
            "react-dom",
            "react-dom/client",
            "motion/react",
            "lucide-react",
            "next-themes",
            "sonner",
            "@tanstack/react-table",
            "@tanstack/react-virtual",
            "use-intl",
        ],
    },
    ssr: {
        external: ["better-sqlite3", "exceljs"],
    },
    plugins: [
        tanstackStart({ srcDirectory: "src" }),
        nitro({ serverDir: false }),
        react(),
        tailwindcss(),
    ],
});
