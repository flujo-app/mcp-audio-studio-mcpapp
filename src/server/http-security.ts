import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";

export interface HttpSecurityOptions {
  host: string;
  port: number;
  mode: "http" | "https";
  token: string;
  allowedOrigins?: string[];
  mediaOrigins?: string[];
}

export function normalizedOrigin(value: string): string {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password
      || url.pathname !== "/" || url.search || url.hash) throw new Error("Origins must be exact HTTP(S) origins.");
  return url.origin;
}

export function validateToken(token: string | undefined): string {
  if (!token || !/^[A-Za-z0-9._~-]{32,256}$/.test(token)) {
    throw new Error("HTTP serving requires MCP_AUDIO_STUDIO_TOKEN: 32-256 URL-safe characters. Generate it with node -e \"console.log(require('crypto').randomBytes(32).toString('base64url'))\".");
  }
  return token;
}

export function httpSecurity(options: HttpSecurityOptions): RequestHandler {
  const expected = createHash("sha256").update(validateToken(options.token)).digest();
  const formatHost = (host: string) => host.includes(":") && !host.startsWith("[") ? "[" + host + "]" : host;
  const own = normalizedOrigin(options.mode + "://" + formatHost(options.host) + ":" + options.port);
  const origins = new Set([own, ...(options.allowedOrigins ?? []).map(normalizedOrigin)]);
  const hosts = new Set([...origins].map(origin => new URL(origin).host.toLowerCase()));
  const local = ["127.0.0.1", "localhost", "::1", "[::1]"].includes(options.host);
  if (local) for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
    const origin = normalizedOrigin(options.mode + "://" + host + ":" + options.port);
    origins.add(origin); hosts.add(new URL(origin).host);
  }
  if (["0.0.0.0", "::", "[::]"].includes(options.host) && !options.allowedOrigins?.length) {
    throw new Error("Wildcard binding requires MCP_AUDIO_STUDIO_ALLOWED_ORIGINS with the public HTTP(S) origin.");
  }
  const allowedHeaders = new Set(["authorization", "content-type", "mcp-protocol-version", "mcp-method",
    "mcp-name", "mcp-param-name", "mcp-param-uri", "mcp-param-cursor", "mcp-session-id", "last-event-id"]);
  return (request, response, next) => {
    response.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" });
    const host = request.headers.host;
    try {
      if (!host || /[\s,/@?#\\]/.test(host) || !hosts.has(new URL(options.mode + "://" + host).host.toLowerCase())) {
        response.status(403).json({ error: "Untrusted Host." }); return;
      }
    } catch { response.status(403).json({ error: "Invalid Host." }); return; }
    const origin = request.headers.origin;
    if (origin && !origins.has(origin)) { response.status(403).json({ error: "Untrusted Origin." }); return; }
    if (origin) {
      response.set("Access-Control-Allow-Origin", origin);
      response.vary("Origin");
      response.set("Access-Control-Expose-Headers", "Mcp-Protocol-Version, Mcp-Session-Id, WWW-Authenticate");
    }
    if (request.method === "OPTIONS") {
      const headers = (request.get("access-control-request-headers") ?? "").toLowerCase().split(",").map(v => v.trim()).filter(Boolean);
      if (!origin || !["GET", "POST", "DELETE"].includes(request.get("access-control-request-method") ?? "")
          || headers.some(header => !allowedHeaders.has(header))) {
        response.status(403).json({ error: "Preflight not allowed." }); return;
      }
      response.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
      response.set("Access-Control-Allow-Headers", [...allowedHeaders].join(", "));
      response.status(204).end(); return;
    }
    // The public endpoints contain only a static login shell and process health.
    if ((request.method === "GET" || request.method === "HEAD") && ["/", "/health"].includes(request.path)) { next(); return; }
    const authorization = request.headers.authorization ?? "";
    const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!supplied || !timingSafeEqual(expected, createHash("sha256").update(supplied).digest())) {
      response.set("WWW-Authenticate", 'Bearer realm="audio-studio"');
      response.status(401).json({ error: "A valid studio access token is required." }); return;
    }
    next();
  };
}

export function standaloneCsp(html: string, mediaOrigins: string[] = []): string {
  const hashes = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
    .map(match => "'sha256-" + createHash("sha256").update(match[1]).digest("base64") + "'");
  const media = mediaOrigins.map(normalizedOrigin).join(" ");
  return "default-src 'none'; script-src " + (hashes.join(" ") || "'none'") +
    "; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob: " + media +
    "; connect-src 'self' data: " + media + "; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
}
