import { describe, expect, it } from "vitest";
import { createStudioRuntime } from "../src/server/actions.js";
describe("atomic project validation", () => {
  it("rejects malformed imported projects without changing the current project", async () => {
    const runtime = await createStudioRuntime();
    const before = runtime.store.snapshot();
    await expect(runtime.call("import_project", { json: '{"schemaVersion":1,"name":"broken","tracks":[]}' })).rejects.toThrow();
    expect(runtime.store.snapshot()).toEqual(before);
  });
  it("rolls back failed mutators and rejects non-finite nested data", async () => {
    const runtime = await createStudioRuntime();
    const before = runtime.store.snapshot();
    await expect(runtime.store.mutate(project => { project.name = "partial"; throw new Error("intentional failure"); })).rejects.toThrow();
    expect(runtime.store.snapshot()).toEqual(before);
    await expect(runtime.store.mutate(project => { project.transport.tempo = Infinity; })).rejects.toThrow();
    expect(runtime.store.snapshot()).toEqual(before);
  });
  it("keeps reset revisions monotonic so connected views can detect replacement", async () => {
    const runtime = await createStudioRuntime();
    await runtime.call("set_project", { name: "first" });
    const revision = runtime.store.snapshot().revision;
    await runtime.call("new_project", { name: "second" });
    expect(runtime.store.snapshot().revision).toBeGreaterThan(revision);
  });
});
