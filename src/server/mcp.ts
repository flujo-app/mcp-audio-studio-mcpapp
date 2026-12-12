import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import type { StudioRuntime } from "./actions.js";
import studioHtml from "virtual:studio-html";

export const STUDIO_RESOURCE_URI = "ui://audio-studio/studio-v1.html";
export const RESOURCE_MIME_TYPE = "text/html;profile=mcp-app";

// ext-apps 1.7.5's server helper is typed against SDK v1. Its runtime only
// normalizes ui/resourceUri and MIME metadata; register that metadata with v2.
export function createStudioMcpServer(runtime: StudioRuntime, mediaOrigins: string[] = []): McpServer {
  const server = new McpServer({
    name: "MCP Audio Studio", version: "0.2.3",
    description: "Interactive digital audio workstation with sequencing, mixing, effects, automation, plugins, and WAV rendering.",
  });
  server.registerResource("Audio Studio UI", STUDIO_RESOURCE_URI,
    { description: "Complete interactive Audio Studio DAW interface.", mimeType: RESOURCE_MIME_TYPE },
    async () => ({ contents: [{
      uri: STUDIO_RESOURCE_URI, mimeType: RESOURCE_MIME_TYPE, text: studioHtml,
      _meta: { ui: { prefersBorder: false, permissions: { microphone: {}, clipboardWrite: {} },
        csp: { connectDomains: mediaOrigins, resourceDomains: mediaOrigins, frameDomains: [] } } },
    }] }));
  for (const [name, action] of runtime.actions) {
    const resourceUri = name === "studio_ui" ? STUDIO_RESOURCE_URI : undefined;
    server.registerTool(name, {
      title: action.title, description: action.description, inputSchema: action.schema,
      annotations: { readOnlyHint: action.readOnly ?? false, destructiveHint: action.destructive ?? false,
        idempotentHint: (action.readOnly ?? false) && name !== "render_audio", openWorldHint: false },
      _meta: { ui: { ...(resourceUri ? { resourceUri } : {}), visibility: ["model", "app"] },
        ...(resourceUri ? { "ui/resourceUri": resourceUri, "openai/outputTemplate": resourceUri } : {}) },
    }, async (input, context) => {
      try { return await runtime.call(name, input, context.mcpReq.signal) as CallToolResult; }
      catch (error) { return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "Tool failed." }] }; }
    });
  }
  return server;
}
