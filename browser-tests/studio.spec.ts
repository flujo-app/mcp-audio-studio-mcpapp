import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
const TOKEN = "browser-test-operator-token-000000000000000000000";
test("standalone login authenticates data without persisting credentials or violating CSP", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Audio Studio" })).toBeVisible();
  await page.getByLabel("Access token").fill("wrong-token-0000000000000000000000000000000");
  await page.getByRole("button", { name: "Open studio" }).click();
  await expect(page.getByRole("alert")).toContainText("Unable to connect");
  await page.getByLabel("Access token").fill(TOKEN);
  await page.getByRole("button", { name: "Open studio" }).click();
  await expect(page.getByText(/Synced · revision/)).toBeVisible();
  expect(await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length, url: location.href })))
    .toEqual({ local: 0, session: 0, url: "http://127.0.0.1:33108/" });
  expect(await context.cookies()).toEqual([]);
  expect(errors).toEqual([]);
  await page.reload();
  await expect(page.getByLabel("Access token")).toBeVisible();
});
test("real bundled MCP App initializes in a sandbox and calls tools through its host bridge", async ({ page, request }) => {
  const html = await readFile("dist/studio-ui.html", "utf8");
  const methods: string[] = [];
  await page.exposeFunction("studioHostTool", async (params: { name: string; arguments?: unknown }) => {
    const response = await request.post("http://127.0.0.1:33108/api/tool/" + encodeURIComponent(params.name),
      { headers: { Authorization: "Bearer " + TOKEN }, data: params.arguments ?? {} });
    expect(response.status()).toBe(200);
    return response.json();
  });
  await page.exposeFunction("recordHostMethod", (method: string) => { methods.push(method); });
  await page.setContent('<iframe title="MCP Audio Studio" sandbox="allow-scripts" style="width:1200px;height:900px"></iframe>');
  await page.evaluate(html => {
    const iframe = document.querySelector("iframe")!;
    window.addEventListener("message", async event => {
      if (event.source !== iframe.contentWindow || event.data?.jsonrpc !== "2.0") return;
      const message = event.data;
      await (window as any).recordHostMethod(message.method);
      if (message.id === undefined) return;
      let result: unknown;
      if (message.method === "ui/initialize") result = { protocolVersion: "2026-01-26",
        hostInfo: { name: "Regression host", version: "1" }, hostCapabilities: { serverTools: {}, downloadFile: {} },
        hostContext: { theme: "dark", displayMode: "inline", availableDisplayModes: ["inline", "fullscreen", "pip"] } };
      else if (message.method === "tools/call") result = await (window as any).studioHostTool(message.params);
      else result = {};
      iframe.contentWindow!.postMessage({ jsonrpc: "2.0", id: message.id, result }, "*");
    });
    iframe.srcdoc = html;
  }, html);
  const app = page.frameLocator("iframe");
  await expect(app.getByText(/Synced · revision/)).toBeVisible();
  await expect(app.getByLabel("Access token")).toHaveCount(0);
  expect(methods).toContain("ui/initialize");
  expect(methods).toContain("tools/call");
});
