import { parentPort, workerData } from "node:worker_threads";
import { renderProject } from "./audio-renderer.js";
try { parentPort!.postMessage({ result: renderProject(workerData.project, workerData.options) }); }
catch (error) { parentPort!.postMessage({ error: error instanceof Error ? error.message : "Rendering failed." }); }
