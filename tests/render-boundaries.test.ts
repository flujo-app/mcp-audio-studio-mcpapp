import { describe, expect, it } from "vitest";
import { createStudioRuntime } from "../src/server/actions.js";
import { renderProject } from "../src/server/audio-renderer.js";
describe("render work boundaries", () => {
  it("rejects unbounded timelines before allocation", async () => {
    const runtime = await createStudioRuntime();
    const project = runtime.store.snapshot();
    project.transport.loopEnd = Number.MAX_SAFE_INTEGER;
    expect(() => renderProject(project)).toThrow("120 seconds");
  });
  it("cancels real worker computation without publishing a render and leaves the runtime usable", async () => {
    const runtime = await createStudioRuntime();
    const controller = new AbortController();
    const render = runtime.call("render_audio", { bars: 16, sampleRate: 96000 }, controller.signal);
    controller.abort();
    await expect(render).rejects.toThrow(/cancel/i);
    expect(runtime.renders.size).toBe(0);
    expect((await runtime.call("get_project", {})).structuredContent).toHaveProperty("project");
  });
});
