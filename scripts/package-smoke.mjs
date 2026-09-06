import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { wireSmoke } from "./wire-smoke.mjs";
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "audio-package-"));
const root = process.cwd();
try {
  const packed = JSON.parse(execFileSync(process.execPath, [process.env.npm_execpath, "pack", "--json", "--ignore-scripts", "--pack-destination", temporary], { cwd: root, encoding: "utf8" }))[0];
  assert.ok(packed.files.some(file => file.path === "dist/index.js"));
  assert.ok(packed.files.some(file => file.path === "dist/studio-ui.html"));
  assert.ok(!packed.files.some(file => file.path.startsWith("tests/")));
  await fs.writeFile(path.join(temporary, "package.json"), '{"private":true}');
  execFileSync(process.execPath, [process.env.npm_execpath, "install", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund", path.join(temporary, packed.filename)], { cwd: temporary, stdio: "pipe" });
  const bin = path.join(temporary, "node_modules", ".bin", "mcp-audio-studio" + (process.platform === "win32" ? ".cmd" : ""));
  await fs.access(bin);
  const entry = process.platform === "win32" ? path.join(temporary, "node_modules/mcp-audio-studio/dist/index.js") : bin;
  for (const modern of [true, false]) await wireSmoke(entry, modern);
  console.log("Installed production-only tarball passed both wire eras, real WAV worker, Apps resource, executable and EOF.");
} finally {
  const resolved = path.resolve(temporary);
  if (path.dirname(resolved) !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith("audio-package-")) throw new Error("Refusing unsafe package fixture cleanup.");
  await fs.rm(resolved, { recursive: true, force: true });
}
