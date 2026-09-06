import { Worker } from "node:worker_threads";
import type { StudioProject } from "../shared/types.js";
import type { RenderedAudio } from "./audio-renderer.js";
import workerSource from "virtual:render-worker";
let activeRenders = 0;
export function renderInWorker(project: StudioProject, options: { sampleRate?: number; bars?: number }, signal?: AbortSignal): Promise<RenderedAudio> {
  signal?.throwIfAborted();
  if (activeRenders >= 2) return Promise.reject(new Error("Two renders are already running. Retry after one completes."));
  activeRenders += 1;
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try { worker = new Worker(workerSource, { eval: true, workerData: { project, options }, resourceLimits: { maxOldGenerationSizeMb: 128 } }); }
    catch (error) { activeRenders -= 1; reject(error); return; }
    let finished = false;
    const finish = (error?: unknown, result?: RenderedAudio) => {
      if (finished) return;
      finished = true; activeRenders -= 1;
      clearTimeout(timer); signal?.removeEventListener("abort", abort);
      void worker.terminate();
      if (error) reject(error); else resolve(result!);
    };
    const abort = () => finish(new Error("Audio render cancelled."));
    const timer = setTimeout(() => finish(new Error("Audio render exceeded the 30-second deadline.")), 30_000);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    worker.once("message", message => {
      if (message.error) finish(new Error(message.error));
      else finish(undefined, { ...message.result, buffer: Buffer.from(message.result.buffer) });
    });
    worker.once("error", error => finish(error));
    worker.once("exit", code => { if (!finished) finish(new Error("Render worker exited before returning audio (code " + code + ").")); });
  });
}
