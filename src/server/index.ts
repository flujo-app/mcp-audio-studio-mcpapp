import { readFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { toNodeHandler } from "@modelcontextprotocol/node";
import express from "express";
import selfsigned from "selfsigned";
import studioHtml from "virtual:studio-html";
import { createStudioRuntime, type StudioRuntime } from "./actions.js";
import { isEntrypoint } from "./is-entrypoint.js";
import { createStudioMcpServer } from "./mcp.js";
import { httpSecurity, normalizedOrigin, standaloneCsp, validateToken, type HttpSecurityOptions } from "./http-security.js";

type Mode = "stdio" | "http" | "https";
export function parseArguments(argv: string[], env = process.env) {
  const modes = argv.filter(value => ["--stdio", "--http", "--https"].includes(value));
  if (modes.length > 1) throw new Error("Choose only one transport.");
  const mode: Mode = modes[0] === "--https" ? "https" : modes[0] === "--http" ? "http" : "stdio";
  const values: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (["--stdio", "--http", "--https"].includes(argv[i])) continue;
    if (!["--port", "--host", "--data"].includes(argv[i]) || !argv[i + 1] || argv[i + 1].startsWith("--")) throw new Error("Unknown or incomplete argument: " + argv[i]);
    values[argv[i]] = argv[++i];
  }
  const portText = values["--port"] ?? env.MCP_AUDIO_STUDIO_PORT ?? "3100";
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Port must be 1-65535.");
  const host = values["--host"] ?? env.MCP_AUDIO_STUDIO_HOST ?? "127.0.0.1";
  if (!host || /[\s/@?#\\]/.test(host)) throw new Error("Invalid bind host.");
  const parseOrigins = (value?: string) => value ? value.split(",").map(item => normalizedOrigin(item.trim())) : [];
  return { mode, port, host, dataPath: values["--data"] ?? env.MCP_AUDIO_STUDIO_DATA,
    token: mode === "stdio" ? undefined : validateToken(env.MCP_AUDIO_STUDIO_TOKEN),
    allowedOrigins: parseOrigins(env.MCP_AUDIO_STUDIO_ALLOWED_ORIGINS),
    mediaOrigins: parseOrigins(env.MCP_AUDIO_STUDIO_MEDIA_ORIGINS) };
}

async function createHttpsOptions(): Promise<https.ServerOptions> {
  const certPath = process.env.MCP_AUDIO_STUDIO_TLS_CERT;
  const keyPath = process.env.MCP_AUDIO_STUDIO_TLS_KEY;
  if (Boolean(certPath) !== Boolean(keyPath)) throw new Error("Configure both TLS certificate and key.");
  if (certPath && keyPath) return { cert: await readFile(certPath), key: await readFile(keyPath) };
  const generated = selfsigned.generate([{ name: "commonName", value: "localhost" }], {
    days: 7, keySize: 2048, algorithm: "sha256",
    extensions: [{ name: "subjectAltName", altNames: [{ type: 2, value: "localhost" }, { type: 7, ip: "127.0.0.1" }] }],
  });
  console.error("[audio-studio] Using an ephemeral self-signed localhost certificate.");
  return { cert: generated.cert, key: generated.private };
}

export function createStudioHttpApp(runtime: StudioRuntime, options: HttpSecurityOptions) {
  const app = express();
  app.disable("x-powered-by");
  app.use(httpSecurity(options));
  app.use(express.json({ limit: "64mb" }));
  const handler = createMcpHandler(() => createStudioMcpServer(runtime, options.mediaOrigins), {
    legacy: "stateless",
    onerror: () => console.error("[audio-studio] Rejected MCP request."),
  });
  const mcp = toNodeHandler(handler, { onerror: () => console.error("[audio-studio] MCP adapter error.") });
  app.get("/", (_request, response) => {
    response.set("Content-Security-Policy", standaloneCsp(studioHtml, options.mediaOrigins));
    response.set("Permissions-Policy", "camera=(), microphone=(self), clipboard-write=(self)");
    response.type("html").send(studioHtml);
  });
  app.get("/health", (_request, response) => response.json({ ok: true, name: "mcp-audio-studio" }));
  app.post("/api/tool/:name", async (request, response) => {
    const controller = new AbortController();
    response.on("close", () => { if (!response.writableEnded) controller.abort(); });
    try { response.json(await runtime.call(request.params.name, request.body, controller.signal)); }
    catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : "Tool failed." }); }
  });
  app.get("/renders/:id", (request, response) => {
    const render = runtime.renders.get(request.params.id);
    if (!render) return response.status(404).json({ error: "Render not found or expired." });
    response.set({ "Content-Type": render.mimeType, "Content-Disposition": 'attachment; filename="' + render.name + '"' });
    response.send(render.buffer);
  });
  app.all("/mcp", (request, response) => { void mcp(request, response, request.body); });
  app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    const code = (error as { status?: number })?.status;
    if (!response.headersSent) response.status(code === 413 ? 413 : code === 400 ? 400 : 500)
      .json({ error: code === 413 ? "Request body too large." : code === 400 ? "Invalid JSON body." : "Internal server error." });
  });
  return { app, close: () => handler.close() };
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  if (argv.includes("--version") || argv.includes("-v")) { console.log("mcp-audio-studio 0.2.3"); return; }
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(`MCP Audio Studio 0.2.3
Usage: mcp-audio-studio [--stdio | --http | --https] [--host address] [--port 3100] [--data path]
HTTP requires MCP_AUDIO_STUDIO_TOKEN (32+ random URL-safe characters).
MCP_AUDIO_STUDIO_ALLOWED_ORIGINS: comma-separated exact HTTP(S) origins for network/proxy use.
MCP_AUDIO_STUDIO_MEDIA_ORIGINS: optional exact HTTP(S) origins for browser audio imports.
MCP_AUDIO_STUDIO_HOST, MCP_AUDIO_STUDIO_PORT, MCP_AUDIO_STUDIO_DATA configure defaults.
MCP_AUDIO_STUDIO_TLS_CERT and MCP_AUDIO_STUDIO_TLS_KEY configure HTTPS.
Each process serves one operator's shared project. Use separate processes/data files for separate operators.`);
    return;
  }
  const options = parseArguments(argv);
  const runtime = await createStudioRuntime(options.dataPath);
  if (options.mode === "stdio") {
    const serving = await serveStdio(() => createStudioMcpServer(runtime, options.mediaOrigins), {
      legacy: "serve", onerror: () => console.error("[audio-studio] Rejected MCP stdio message."),
    });
    process.once("SIGTERM", () => { void serving.close(); });
    process.once("SIGINT", () => { void serving.close(); });
    return;
  }
  const serving = createStudioHttpApp(runtime, { ...options, mode: options.mode, token: options.token! });
  const server = options.mode === "https" ? https.createServer(await createHttpsOptions(), serving.app) : http.createServer(serving.app);
  server.requestTimeout = 65_000;
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(options.port, options.host, resolve); });
  const close = () => { server.close(); server.closeAllConnections(); void serving.close(); };
  process.once("SIGTERM", close); process.once("SIGINT", close);
  console.error("[audio-studio] " + options.mode.toUpperCase() + " studio on " + options.host + ":" + options.port + "; MCP endpoint /mcp.");
}
const runningAsCompiledBunExecutable = Boolean((globalThis as Record<string, unknown>).Bun) && !/\.[cm]?[jt]sx?$/i.test(process.argv[1] ?? "");
if (isEntrypoint(import.meta.url) || runningAsCompiledBunExecutable) {
  main().catch((error) => { console.error("[audio-studio] " + (error instanceof Error ? error.message : "Startup failed.")); process.exitCode = 1; });
}
