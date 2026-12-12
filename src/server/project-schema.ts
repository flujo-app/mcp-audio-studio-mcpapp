import { z } from "zod";
import type { StudioProject } from "../shared/types.js";
const text = z.string().max(1024);
const identity = text.min(1);
const number = z.number().finite();
const step = number.int().min(0).max(1_000_000);
const parameters = z.record(z.string().max(256), number);
const mixer = z.object({ volume: number.min(0).max(4), pan: number.min(-1).max(1), mute: z.boolean(), solo: z.boolean(), sendA: number.min(0).max(1), sendB: number.min(0).max(1) });
const clipPosition = { id: identity, name: text, startStep: step, lengthSteps: number.int().min(1).max(1_000_000) };
const track = z.object({
  id: identity, name: text, color: text, type: z.enum(["instrument", "audio"]),
  instrument: z.object({ kind: z.enum(["synth", "drum", "sampler", "wam", "vst3"]), name: text, preset: text,
    waveform: z.enum(["sine", "square", "sawtooth", "triangle"]), octave: number.int().min(-4).max(4),
    parameters: z.record(z.string().max(256), z.union([number, text, z.boolean()])) }),
  steps: z.array(z.object({ enabled: z.boolean(), note: number.int().min(0).max(127), velocity: number.min(0).max(1), gate: number.min(0.01).max(4) })).min(1).max(256),
  patterns: z.array(z.object(clipPosition)).max(512).optional(),
  clips: z.array(z.object({ ...clipPosition, gain: number.min(0).max(4), mimeType: text,
    dataUrl: z.string().max(64 * 1024 * 1024).optional(), sourceUrl: text.optional() })).max(256),
  mixer, eq: z.object({ low: number.min(-24).max(24), lowMid: number.min(-24).max(24), highMid: number.min(-24).max(24), high: number.min(-24).max(24) }),
  effects: z.array(z.object({ id: identity, name: text, type: z.enum(["filter", "delay", "reverb", "distortion", "compressor", "chorus", "limiter"]),
    enabled: z.boolean(), mix: number.min(0).max(1), parameters })).max(64),
  plugins: z.array(z.object({ id: identity, name: text, vendor: text, format: z.enum(["builtin", "wam", "vst3"]), enabled: z.boolean(),
    uri: text.optional(), path: text.optional(), parameters, state: z.string().max(4 * 1024 * 1024).optional() })).max(64),
});
const schema = z.object({
  schemaVersion: z.literal(1), id: identity, name: text, revision: number.int().nonnegative(), createdAt: text, updatedAt: text,
  transport: z.object({ tempo: number.min(30).max(300), numerator: number.int().min(1).max(16),
    denominator: z.union([z.literal(2), z.literal(4), z.literal(8), z.literal(16)]), swing: number.min(0).max(0.75),
    stepsPerBeat: number.int().min(1).max(8), playing: z.boolean(), recording: z.boolean(), metronome: z.boolean(),
    positionStep: step, loopStart: step, loopEnd: step }).refine(value => value.loopEnd > value.loopStart, "Loop end must follow start."),
  master: mixer, tracks: z.array(track).max(64),
  automation: z.array(z.object({ id: identity, name: text, target: text, color: text, min: number, max: number,
    enabled: z.boolean(), points: z.array(z.object({ step, value: number, curve: z.enum(["linear", "hold", "smooth"]) })).max(4096) })).max(512),
});
export function parseStudioProject(value: unknown): StudioProject {
  if (Buffer.byteLength(JSON.stringify(value), "utf8") > 64 * 1024 * 1024) throw new Error("Project exceeds 64 MiB.");
  const parsed = schema.parse(value);
  const identifiers = parsed.tracks.map(track => track.id);
  if (new Set(identifiers).size !== identifiers.length) throw new Error("Track IDs must be unique.");
  // Legacy documents may omit patterns; ProjectStore's normalizer fills those.
  return parsed as StudioProject;
}
