import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "virtual:studio-html": fileURLToPath(new URL("./tests/studio-html.ts", import.meta.url)),
      "virtual:render-worker": fileURLToPath(new URL("./tests/render-worker-source.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    coverage: { reporter: ["text", "json-summary"] },
  },
});
