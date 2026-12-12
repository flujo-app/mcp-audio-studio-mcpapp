# MCP Audio Studio

An interactive digital audio workstation delivered as an MCP server and MCP App. It combines an FL-style channel rack, piano roll, playlist, mixer, effects, automation, plugin slots, audio-file tracks, microphone recording, and offline WAV rendering in one package.

![MCP Audio Studio channel rack](docs/audio-studio.png)

The model and the person use the same authoritative project. Every UI action calls an MCP tool; every model-side edit becomes visible in an open studio through revision polling.

## What works

- Tempo, time signature, swing, metronome, loop, play/stop, and microphone record controls.
- Instrument and audio tracks with a 16-step channel rack and chromatic piano roll.
- Audio file import, clip placement, gain/trim metadata, and browser playback.
- Per-channel and master volume, pan, mute, solo, sends, and animated meters.
- Four-band equalizer and filter, delay, reverb, distortion, compressor, chorus, and limiter slots.
- Playback and render automation for master/track mixing, EQ, sends, built-in effects, instrument parameters, and numeric plugin parameters, with linear, hold, and smooth control points.
- Built-in DSP slots, browser-safe Web Audio Module (WAM) slots, and VST3 control/state slots.
- Pure-JavaScript stereo WAV rendering, returned as playable MCP audio content.
- Project persistence, import, and export.
- stdio, Streamable HTTP, and HTTPS transports.
- Standalone browser mode at the HTTP/HTTPS server root.

## Run it

### npm via npx (recommended)

The package is published on [npm](https://www.npmjs.com/package/mcp-audio-studio). With Node.js 22 or 24 LTS, run it without installing or cloning the repository:

```bash
# MCP stdio
npx -y mcp-audio-studio@latest --stdio

# HTTP MCP endpoint + standalone studio (generate once, keep the token private)
export MCP_AUDIO_STUDIO_TOKEN="$(node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))")"
npx -y mcp-audio-studio@latest --http --port 3100
```

The HTTP studio opens at `http://127.0.0.1:3100/`; enter the configured token in its login form. The MCP endpoint is `http://127.0.0.1:3100/mcp`; configure your HTTP client to send `Authorization: Bearer <token>`. The browser keeps the token only in memory, so reloading requires login again. Stdio uses its parent process access and needs no HTTP token.

### One standalone executable

Download the executable for Windows, macOS, or Linux from [GitHub Releases](https://github.com/flujo-app/mcp-audio-studio-mcpapp/releases). It contains the server, MCP App, runtime, and JavaScript dependencies.

```powershell
# MCP stdio
./mcp-audio-studio-windows-x64.exe --stdio

# HTTPS MCP endpoint + standalone studio
# Set MCP_AUDIO_STUDIO_TOKEN to a private random token of at least 32 characters first.
./mcp-audio-studio-windows-x64.exe --https --port 3100
```

Without configured certificates, HTTPS mode creates an ephemeral self-signed localhost certificate. For a trusted certificate, set `MCP_AUDIO_STUDIO_TLS_CERT` and `MCP_AUDIO_STUDIO_TLS_KEY`.

### From source

For local development from a checked-out repository:

```bash
npm install
npm run build
node ./dist/index.js --stdio
node ./dist/index.js --http --port 3100
```

### MCP client configuration

Use the npm package in an MCP client without a separate installation:

```json
{
  "mcpServers": {
    "audio-studio": {
      "command": "npx",
      "args": ["-y", "mcp-audio-studio@latest", "--stdio"]
    }
  }
}
```

For a checked-out repository instead:

```json
{
  "mcpServers": {
    "audio-studio": {
      "command": "node",
      "args": ["./dist/index.js", "--stdio"]
    }
  }
}
```

For a downloaded executable, replace `command` with its absolute path and use `["--stdio"]` for `args`.

Call `studio_ui` to render the studio. The tool declares `_meta.ui.resourceUri = "ui://audio-studio/studio-v1.html"`, and the resource uses the portable `text/html;profile=mcp-app` MIME type and MCP Apps bridge.

## MCP tools

| Area | Tools |
| --- | --- |
| Studio and project | `studio_ui`, `get_project`, `new_project`, `set_project`, `import_project`, `export_project` |
| Transport | `set_transport` |
| Tracks and notes | `add_track`, `update_track`, `remove_track`, `set_steps` |
| Audio clips | `add_audio_clip`, `update_audio_clip`, `remove_audio_clip` |
| Mixing | `set_mixer`, `set_equalizer` |
| Effects | `add_effect`, `update_effect`, `remove_effect` |
| Plugins | `add_plugin`, `update_plugin`, `remove_plugin` |
| Automation | `upsert_automation`, `remove_automation` |
| Rendering | `render_audio`, `get_render` |

All data tools work without a UI and return model-readable text plus structured content. `studio_ui` is the dedicated render tool, avoiding unnecessary iframe remounts.

## VST3 and WAM support

MCP Apps run in a sandboxed browser iframe, which cannot load native `.dll`, `.so`, or `.vst3` binaries. This release therefore provides:

- WAM URL slots for browser-safe plugin modules.
- VST3 slots with paths, enable/bypass, parameters, opaque state, and automation targets.
- A stable project/tool representation intended for a future native plugin-host bridge.

The bundled Web Audio and offline render engines process built-in instruments/effects. Native VST3 DSP is not executed in this release; representing it otherwise would be unsafe and technically inaccurate. A native bridge should isolate each plugin in its own process and use licensed VST3 hosting APIs.

## Persistence and audio files

Pass `--data ./studio-project.json` or set `MCP_AUDIO_STUDIO_DATA` to persist every revision. Imported audio is stored as a data URL inside the project. Browser imports and microphone recordings are normalized to PCM WAV so browser playback and offline rendering use the same asset; direct MCP imports should provide PCM/float WAV data. Offline rendering always emits 16-bit stereo WAV.

Recent renders are kept in memory (up to eight and 128 MiB total) and are accessible with `get_render` or authenticated `GET /renders/:id`. Rendering runs in a cancellable worker with a 30-second deadline, at most two concurrent renders, and a limit of 120 seconds / 6 million frames per render. Reduce bars or sample rate for larger arrangements. Projects are validated before replacing state; failed edits do not partially mutate the project.

## Development

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run serve
```

`npm run build` produces a single `./dist/index.js` with the React MCP App and render worker embedded. Run `npm run test:wire` and `npm run test:package` after building to verify actual modern/legacy stdio and an installed production-only tarball. `npx playwright install chromium && npm run test:browser` exercises standalone login and the sandboxed Apps bridge. CI covers Node 22/24, Windows/Linux/macOS, and native Bun executables.

Server transport uses split SDK v2 with explicit 2026-07-28 serving and deliberate 2025-era fallback. HTTP creates a fresh MCP server per request while retaining the same operator-owned project. Modern calls include their required protocol envelope and routing headers. Current Apps 1.7.5 still uses SDK v1 internally; those build dependencies are bundled into the browser view. The production server registers portable Apps metadata directly through SDK v2.

### Publishing to npm

To publish the current version:

```bash
npm run release
```

The release command signs in through npm when necessary, runs the complete
check suite, publishes the package publicly, and confirms that npm serves the
version. It is safe to rerun: if that exact version is already published, it
verifies the project and skips the duplicate publish.

Run `npm run release:check` to validate the release helper without publishing.

## Security

- One process serves one operator and one shared project. Use separate processes, tokens and data paths for separate operators.
- HTTP requires `MCP_AUDIO_STUDIO_TOKEN` (32–256 random URL-safe characters) on MCP, tool and render routes, including loopback. Only the credential-free UI shell and basic process health are public. Tokens are never placed in the Apps resource, project, cookies, browser storage or URLs.
- Exact Host and Origin allowlists apply even with a valid token. For a proxy or network bind, set `MCP_AUDIO_STUDIO_ALLOWED_ORIGINS` to comma-separated public HTTP(S) origins, for example `https://studio.example.com`. Wildcard binding requires this explicit configuration; forwarded headers do not establish trust. Use trusted HTTPS when carrying tokens over a network.
- Responses use no-store/no-referrer; the standalone page has a restrictive CSP and all JSON bodies have a 64 MiB limit.
- MCP App permissions request microphone and clipboard-write; hosts may deny either capability.
- The app declares inline, fullscreen, and picture-in-picture (`pip`) display-mode support; the host chooses which declared modes are available.
- Remote audio requires explicit `MCP_AUDIO_STUDIO_MEDIA_ORIGINS` (comma-separated exact HTTP(S) origins), which also declares the required Apps CSP domains. With none configured, use local audio imports. Network audio reads have a 15-second timeout. WAM/VST3 slots remain inert metadata; remote plugin code is never loaded.
- VST3 paths are metadata only and are never executed.

See [SECURITY.md](SECURITY.md) for reporting vulnerabilities.

## License

MIT
