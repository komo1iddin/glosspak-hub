import { defineConfig } from "drizzle-kit";

export default defineConfig({
    dialect: "sqlite",
    out: "./drizzle",
    schema: ["./server/core/db/schema.ts", "./server/modules/*/schema.ts", "./drizzle/pending/*.ts"],
    dbCredentials: { url: "./data/hub.db" },
});
