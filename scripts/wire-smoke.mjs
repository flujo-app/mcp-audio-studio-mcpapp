import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
import path from "node:path";
const META = { "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "package-probe", version: "1" },
  "io.modelcontextprotocol/clientCapabilities": {} };
export async function wireSmoke(entry, modern = true, standalone = false) {
  const child = spawn(standalone ? entry : process.execPath, standalone ? ["--stdio"] : [entry, "--stdio"], { stdio: ["pipe", "pipe", "pipe"] });
  const closed = once(child, "close");
  let nextId = 0, stderr = "";
  const pending = new Map();
  child.stderr.on("data", chunk => { stderr += chunk; });
  const lines = createInterface({ input: child.stdout });
  lines.on("line", line => {
    let message;
    try { message = JSON.parse(line); assert.equal(message.jsonrpc, "2.0"); }
    catch (error) { for (const { reject } of pending.values()) reject(error); return; }
    const task = pending.get(message.id);
    if (task) { pending.delete(message.id); clearTimeout(task.timer); task.resolve(message); }
  });
  const notify = (method, params = {}) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params: { ...params, ...(modern ? { _meta: META } : {}) } }) + "\n");
  function request(method, params = {}) {
    const id = ++nextId;
    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error("Timed out: " + method + "; " + stderr)); }, 20_000);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params: { ...params, ...(modern ? { _meta: META } : {}) } }) + "\n");
    });
    return { id, promise };
  }
  const call = async (method, params) => (await request(method, params).promise);
  try {
    const opening = modern ? await call("server/discover") : await call("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "legacy-probe", version: "1" } });
    assert.ok(opening.result);
    if (modern) { assert.equal(opening.result.resultType, "complete"); assert.ok(opening.result._meta["io.modelcontextprotocol/serverInfo"]); }
    else notify("notifications/initialized");
    const tools = (await call("tools/list")).result.tools;
    assert.ok(tools.length >= 20);
    assert.ok(tools.find(tool => tool.name === "studio_ui")._meta["ui/resourceUri"]);
    await call("tools/call", { name: "set_project", arguments: { name: "Package wire probe" } });
    const project = (await call("tools/call", { name: "get_project", arguments: {} })).result;
    assert.equal(project.structuredContent.project.name, "Package wire probe");
    if (modern) assert.equal(project.resultType, "complete");
    const invalid = await call("tools/call", { name: "set_transport", arguments: { tempo: -1 } });
    assert.equal(invalid.result.isError, true);
    const unknown = await call("tools/call", { name: "does_not_exist", arguments: {} });
    assert.ok(unknown.error || unknown.result?.isError);
    const resource = (await call("resources/read", { uri: "ui://audio-studio/studio-v1.html" })).result.contents[0];
    assert.equal(resource.mimeType, "text/html;profile=mcp-app");
    assert.ok(resource.text.includes("Audio Studio"));
    assert.deepEqual(resource._meta.ui.csp.connectDomains, []);
    // Exercise the packaged worker, rather than only importing the renderer.
    const rendered = (await call("tools/call", { name: "render_audio", arguments: { bars: 1, sampleRate: 22050 } })).result;
    assert.equal(Buffer.from(rendered.content.find(item => item.type === "audio").data, "base64").subarray(0, 4).toString(), "RIFF");
    child.stdin.end();
    const [code] = await Promise.race([closed, new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error("Server did not close on EOF.")), 5_000); timer.unref(); })]);
    assert.equal(code, 0, stderr);
  } finally {
    for (const task of pending.values()) clearTimeout(task.timer);
    if (child.exitCode === null) child.kill();
    lines.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  for (const modern of [true, false]) await wireSmoke(path.resolve(process.argv[2] ?? "dist/index.js"), modern, process.argv.includes("--standalone"));
  console.log("Modern and legacy stdio, Apps metadata, project persistence, WAV worker and clean EOF passed.");
}
