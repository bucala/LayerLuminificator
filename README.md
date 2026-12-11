# LayerLuminificator

Offline, cross-platform app for turning 2D images into watertight, 3D-printable lithophanes and chromaphanes (CMYK filament paintings). Targets Windows, Linux, Android and Web/PWA from one codebase.

- Architecture and roadmap: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Phase 0 spike results: [docs/phase0-spikes.md](docs/phase0-spikes.md)
- Phase 1 implementation notes: [docs/phase1-notes.md](docs/phase1-notes.md)
- Phase 2 implementation notes: [docs/phase2-notes.md](docs/phase2-notes.md)

**Status:** Phase 2 (shapes I and workflow). Imports photos, edits them (crop, rotate, mirror, brightness/contrast/gamma, tone curve, sharpening, smoothing), and generates watertight flat, curved, lampshade and night-light lithophanes. Outlines can be rectangular, oval, heart-shaped, or traced from the picture (brightness threshold or transparency). Frame, hanging holes and stand base are available on rectangular sheets. Printer/filament profiles (TD, nozzle, layer height), `.llproj` project files, live coarse preview with automatic full-resolution refine, backlit/thickness/wireframe previews, and 3MF or STL export with slicer hints.

## Repository layout

```
apps/
  web/                 Web / PWA host (Vite + vite-plugin-pwa)
  desktop-mobile/      Tauri v2 host (Windows, Linux, Android); Rust shell in src-tauri/
packages/
  app/                 React UI shared by both hosts (image editor, shape panels, build pipeline)
  viewport/            Three.js / react-three-fiber viewport (backlit, shaded, thickness, wireframe)
  engine-client/       Worker pool, cancellation, typed engine client (UI thread)
  engine-worker/       Worker entry + environment-agnostic engine core + Manifold spike
  engine-wasm/         Generated WASM package (output of `pnpm build:wasm`, not committed)
  platform/            PlatformAdapter interface with web and Tauri implementations
  schemas/             Zod schemas and shared TS types
crates/
  ll-core/             Mesh, HeightField, manifold/watertight validator
  ll-image/            Luminance extraction, resampling, tone edits, thickness mapping
  ll-mesh/             Height field → closed solid builder (relief, coarse back, walls, holes)
  ll-generators/       Flat and curved lithophane generators (frame, holes, base)
  ll-export/           Binary STL writer
  ll-wasm/             wasm-bindgen facade (the only crate that knows about JS)
tools/llgen/           Headless runner: golden mesh tests and benchmarks on the production WASM
fixtures/golden/       Golden test cases and expected mesh hashes
```

## Prerequisites

- Node.js ≥ 22 and pnpm 11 (`corepack enable`)
- Rust stable with the `wasm32-unknown-unknown` target (pinned in `rust-toolchain.toml`)
- [wasm-pack](https://github.com/drager/wasm-pack)
- Desktop builds: the [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS
- Android builds: Android SDK + NDK (`NDK_HOME` set), JDK 17+

## Common commands

```sh
pnpm install
pnpm build:wasm          # compile crates/ll-wasm into packages/engine-wasm/pkg (required first)

pnpm dev                 # web host at http://localhost:5173
pnpm tauri dev           # desktop app
pnpm tauri android dev   # Android (device or emulator)

pnpm test:rust           # cargo test --workspace
pnpm test                # TypeScript unit tests (vitest)
pnpm typecheck
pnpm golden              # golden mesh regression tests (pnpm golden:update to accept changes)
pnpm --filter @ll/llgen bench
pnpm format              # prettier
```

Production builds: `pnpm build` (web/PWA, output in `apps/web/dist`), `pnpm tauri build` (desktop installers), `pnpm tauri android build` (APK/AAB).

## License

MIT
