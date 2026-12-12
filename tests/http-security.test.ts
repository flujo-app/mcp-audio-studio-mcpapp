import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { createStudioRuntime } from "../src/server/actions.js";
import { createStudioHttpApp, parseArguments } from "../src/server/index.js";
import { httpSecurity, normalizedOrigin } from "../src/server/http-security.js";

const TOKEN = "test-operator-token-000000000000000000000000000";
const closeables: Array<() => Promise<void>> = [];
afterEach(async () => { await Promise.all(closeables.splice(0).map(close => close())); });
async function studio() {
  const runtime = await createStudioRuntime();
  const server = http.createServer();
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const serving = createStudioHttpApp(runtime, { host: "127.0.0.1", port, mode: "http", token: TOKEN, allowedOrigins: ["https://trusted.example"] });
  server.on("request", serving.app);
  closeables.push(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await serving.close(); });
  const base = "http://127.0.0.1:" + port;
  const request = (path: string, init: RequestInit = {}, authenticated = true) => fetch(base + path, {
    ...init, headers: { ...(authenticated ? { Authorization: "Bearer " + TOKEN } : {}), ...init.headers },
  });
  return { runtime, request, base };
}
const envelope = { "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "raw-test", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} };
async function rpc(request: Awaited<ReturnType<typeof studio>>["request"], method: string, params: Record<string, unknown> = {}, headers: Record<string,string> = {}) {
  const response = await request("/mcp", { method: "POST", headers: { "Content-Type": "application/json",
    Accept: "application/json, text/event-stream", "Mcp-Protocol-Version": "2026-07-28", "Mcp-Method": method,
    ...(typeof params.name === "string" ? { "Mcp-Name": params.name } : {}),
    ...(typeof params.uri === "string" ? { "Mcp-Name": params.uri } : {}), ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: envelope } }) });
  const text = await response.text();
  const data = text.startsWith("event:") || text.startsWith("data:") ? JSON.parse(text.split("\n").find(line => line.startsWith("data:"))!.slice(5)) : JSON.parse(text);
  return { response, data };
}
describe("real HTTP security and modern MCP", () => {
  it("requires explicit strong token and validates CLI/proxy configuration", () => {
    expect(() => parseArguments(["--http"], {})).toThrow("TOKEN");
    expect(() => parseArguments(["--port", "NaN"], {})).toThrow("Port");
    expect(() => parseArguments(["--http", "--stdio"], {})).toThrow("one transport");
    expect(() => parseArguments(["--host"], {})).toThrow("incomplete");
    expect(() => normalizedOrigin("https://example.com/path")).toThrow();
    expect(normalizedOrigin("https://example.com:443")).toBe("https://example.com");
    expect(() => httpSecurity({ mode: "http", host: "0.0.0.0", port: 3100, token: TOKEN })).toThrow("Wildcard");
  });
  it("exposes only credential-free static shell and process health publicly", async () => {
    const { request } = await studio();
    const health = await request("/health", {}, false);
    expect(await health.json()).toEqual({ ok: true, name: "mcp-audio-studio" });
    const page = await request("/", {}, false);
    expect(page.status).toBe(200);
    expect(await page.text()).not.toContain(TOKEN);
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    for (const response of [health, page]) {
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });
  it("authenticates all sensitive routes and never accepts session IDs or cookies as credentials", async () => {
    const { request } = await studio();
    for (const path of ["/mcp", "/api/tool/get_project", "/renders/anything"]) {
      for (const headers of [{}, { "Mcp-Session-Id": TOKEN }, { Cookie: "token=" + TOKEN }, { Authorization: "Bearer wrong-token" }] as Array<Record<string, string>>) {
        const response = await request(path, { headers }, false);
        expect(response.status).toBe(401);
        expect(response.headers.get("www-authenticate")).toContain("Bearer");
      }
    }
  });
  it("rejects hostile/nonserialized/null Origins and Host attacks even with a valid bearer", async () => {
    const { request, base } = await studio();
    for (const Origin of ["https://hostile.example", "null", base + "/", base + ".attacker.example"]) {
      expect((await request("/health", { headers: { Origin } })).status).toBe(403);
    }
    for (const Host of ["attacker.example", "localhost.evil.example", "trusted.example:1234"]) {
      const status = await new Promise<number>(resolve => {
        const raw = http.request(base + "/health", { headers: { Host, Authorization: "Bearer " + TOKEN } }, response => { response.resume(); resolve(response.statusCode!); });
        raw.end();
      });
      expect(status, Host).toBe(403);
    }
    const trusted = await request("/health", { headers: { Origin: "https://trusted.example" } });
    expect(trusted.status).toBe(200);
    expect(trusted.headers.get("access-control-allow-origin")).toBe("https://trusted.example");
    const preflight = await request("/mcp", { method: "OPTIONS", headers: {
      Origin: "https://trusted.example", "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization, content-type, mcp-protocol-version, mcp-method, mcp-param-name" } }, false);
    expect(preflight.status).toBe(204);
    expect((await request("/mcp", { method: "OPTIONS", headers: { Origin: "https://hostile.example" } }, false)).status).toBe(403);
  });
  it("serves modern discovery, deterministic tools, typed results and Apps metadata without sessions", async () => {
    const { request } = await studio();
    const discovery = await rpc(request, "server/discover");
    expect(discovery.response.status).toBe(200);
    expect(discovery.data.result._meta).toHaveProperty("io.modelcontextprotocol/serverInfo");
    expect(discovery.response.headers.get("mcp-session-id")).toBeNull();
    const first = await rpc(request, "tools/list");
    const second = await rpc(request, "tools/list");
    expect(first.data.result.tools).toEqual(second.data.result.tools);
    expect(first.data.result._meta).toHaveProperty("io.modelcontextprotocol/serverInfo");
    const studioTool = first.data.result.tools.find((tool: { name: string }) => tool.name === "studio_ui");
    expect(studioTool._meta["ui/resourceUri"]).toBe(studioTool._meta.ui.resourceUri);
    const read = await rpc(request, "resources/read", { uri: studioTool._meta.ui.resourceUri });
    expect(read.data.result.contents[0]).toMatchObject({ mimeType: "text/html;profile=mcp-app",
      _meta: { ui: { csp: { connectDomains: [], resourceDomains: [], frameDomains: [] }, permissions: { microphone: {}, clipboardWrite: {} } } } });
    const call = await rpc(request, "tools/call", { name: "get_project", arguments: {} });
    expect(call.data.result.resultType).toBe("complete");
    expect(call.data.result.structuredContent.project).toHaveProperty("tracks");
    expect(call.response.headers.get("cache-control")).toContain("no-store");
  });
  it("persists one operator's project across stateless requests while rejecting concurrent unauthorized principals", async () => {
    const first = await studio(), second = await studio();
    const outcomes = await Promise.all([
      rpc(first.request, "tools/call", { name: "set_project", arguments: { name: "Operator One" } }),
      first.request("/api/tool/set_project", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer different-operator" }, body: '{"name":"ATTACK"}' }),
      rpc(second.request, "tools/call", { name: "set_project", arguments: { name: "Operator Two" } }),
    ]);
    expect((outcomes[1] as Response).status).toBe(401);
    const one = await rpc(first.request, "tools/call", { name: "get_project", arguments: {} });
    const two = await rpc(second.request, "tools/call", { name: "get_project", arguments: {} });
    expect(one.data.result.structuredContent.project.name).toBe("Operator One");
    expect(two.data.result.structuredContent.project.name).toBe("Operator Two");
  });
  it("protects actual WAV downloads and returns tool errors without mutating on invalid input", async () => {
    const { request, runtime } = await studio();
    const invalid = await rpc(request, "tools/call", { name: "set_transport", arguments: { tempo: -1 } });
    expect(invalid.data.result.isError).toBe(true);
    const rendered = await runtime.call("render_audio", { bars: 1, sampleRate: 22050 });
    const id = String(rendered.structuredContent!.renderId);
    expect((await request("/renders/" + id, {}, false)).status).toBe(401);
    const download = await request("/renders/" + id);
    expect(download.headers.get("content-type")).toContain("audio/wav");
    expect(Buffer.from(await download.arrayBuffer()).subarray(0, 4).toString()).toBe("RIFF");
  });

  it("propagates actual HTTP cancellation into the render worker", async () => {
    const { request, runtime } = await studio();
    const action = runtime.actions.get("render_audio")!;
    const render = action.handler;
    let started!: () => void;
    let receivedSignal: AbortSignal | undefined;
    const entered = new Promise<void>(resolve => { started = resolve; });
    action.handler = (input, signal) => { receivedSignal = signal; started(); return render(input, signal); };
    const controller = new AbortController();
    const pending = request("/mcp", { method: "POST", signal: controller.signal,
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "Mcp-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": "render_audio" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "render_audio", arguments: { bars: 16, sampleRate: 96000 }, _meta: envelope } }) });
    const rejected = pending.catch(error => error);
    await entered;
    controller.abort();
    expect(await rejected).toBeInstanceOf(Error);
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(receivedSignal?.aborted).toBe(true);
    expect(runtime.renders.size).toBe(0);
    expect((await rpc(request, "tools/call", { name: "get_project", arguments: {} })).data.result).toBeDefined();
  });
  it("rejects inconsistent and unknown modern versions while retaining legacy initialize", async () => {
    const { request } = await studio();
    const mismatched = await rpc(request, "tools/list", {}, { "Mcp-Protocol-Version": "2025-11-25" });
    expect(mismatched.response.status).toBe(400);
    expect(mismatched.data.error).toBeDefined();
    const unsupported = await request("/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      "Mcp-Method": "server/discover", "Mcp-Protocol-Version": "2099-01-01" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "server/discover", params: { _meta: { ...envelope, "io.modelcontextprotocol/protocolVersion": "2099-01-01" } } }) });
    expect(unsupported.status).toBe(400);
    expect((await unsupported.json()).error.code).toBe(-32022);

    const legacy = await request("/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "legacy", version: "1" } } }) });
    expect(legacy.status).toBe(200);
    expect(await legacy.text()).toContain("serverInfo");
  });
});
