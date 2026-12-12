import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
export default buildSync({
  entryPoints: [fileURLToPath(new URL("../src/server/render-worker.ts", import.meta.url))],
  bundle: true, platform: "node", format: "cjs", target: "node22", write: false,
}).outputFiles[0].text;
