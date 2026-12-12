import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./browser-tests", workers: 1, timeout: 30_000, reporter: "list",
  use: { baseURL: "http://127.0.0.1:33108", headless: true,
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } },
  webServer: { command: "node dist/index.js --http --port 33108", url: "http://127.0.0.1:33108/health",
    reuseExistingServer: false, env: { MCP_AUDIO_STUDIO_TOKEN: "browser-test-operator-token-000000000000000000000", MCP_AUDIO_STUDIO_DATA: "" } },
});
