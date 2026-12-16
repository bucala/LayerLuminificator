# LayerLuminificator

[![CI](https://github.com/bucala/LayerLuminificator/actions/workflows/ci.yml/badge.svg)](https://github.com/bucala/LayerLuminificator/actions/workflows/ci.yml)

Offline, cross-platform app for turning 2D images into watertight, 3D-printable lithophanes and chromaphanes (CMYK filament paintings). Targets Windows, Linux, Android and Web/PWA from one codebase.

- Architecture and roadmap: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Getting started and printing: [docs/USER-GUIDE.md](docs/USER-GUIDE.md)
- Changes since the previous checkpoint: [CHANGELOG.md](CHANGELOG.md)
- Platform test results and remaining release checks: [docs/RELEASE-CHECKLIST.md](docs/RELEASE-CHECKLIST.md)
- Phase 0 spike results: [docs/phase0-spikes.md](docs/phase0-spikes.md)
- Phase 1 implementation notes: [docs/phase1-notes.md](docs/phase1-notes.md)
- Phase 2 implementation notes: [docs/phase2-notes.md](docs/phase2-notes.md)
- Phase 3 implementation notes: [docs/phase3-notes.md](docs/phase3-notes.md)
- Phase 4 implementation notes: [docs/phase4-notes.md](docs/phase4-notes.md)

**Chromaphane studio:** switch to **Chromaphane** to build a flat CMYKW print, simulate a backlight, and export registered filament bodies. The studio also exports a calibration wedge and a single-extruder approximation with a filament-swap schedule.

**Web app:** use **Install app** when the browser offers it, or check the browser menu. After the first online load, the app and its mesh engines are cached for offline use. Supported installed browsers can open `.llproj` files from the operating system. The Project panel can keep one browser copy, separate from downloaded projects. Download a backup before clearing site data or changing browsers.

**Phone layout:** open **Edit** for picture and model settings or **Print & export** for projects, profiles, and export. Tap the active button again to give the preview the full work area.

**Android sharing:** use **Share 3MF**, **Share STL**, or **Share STL ZIP**
to open the Android share sheet with a generated model. The app does not
send the file until you select a recipient in Android. Android runs one
mesh worker by default, or up to two when the browser reports at least
8 GB of device memory.

**Large models:** above three million triangles, the viewer uses a coarse mesh if one fits. Export still uses the full mesh. This limits display complexity, not build memory.

**App settings:** open the gear icon to choose **Slovenský** or **English** and a light or dark theme. Both choices are saved locally. The language setting covers the main interface; some help text, error details, and export notes are not yet available in both languages.

**Status:** The core lithophane and chromaphane workflows are implemented. Windows debug installers were built locally, and Android sharing was tested in an emulator. Linux packaging, production signing, and physical print validation are still pending. Phase 6 has started with keyboard access and large-model previews; the [roadmap](docs/ARCHITECTURE.md#4-phased-development-roadmap) lists the remaining work.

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
  ll-color/            Colour solver, calibration lattice and filament bodies
  ll-export/           STL, 3MF and ZIP writers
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

### Desktop installers

On Windows, run `pnpm tauri build --bundles msi nsis`. On Linux, run
`pnpm tauri build --bundles appimage deb rpm`. Installers are written under
`apps/desktop-mobile/src-tauri/target/release/bundle`. The CI desktop job
builds unsigned debug installers for testing, not distribution. The app
does not check for updates.

### Android release signing

Set `LL_ANDROID_KEYSTORE` to the absolute path to your upload keystore and set
`LL_ANDROID_STORE_PASSWORD`, `LL_ANDROID_KEY_ALIAS`, and `LL_ANDROID_KEY_PASSWORD`
in the build environment. Keep the keystore and credentials out of the repository.
Run `pnpm tauri android build --aab --target aarch64` and verify the resulting
AAB with `jarsigner -verify`. With no signing variables, release builds remain
unsigned; a partial configuration fails instead of producing an unsigned build.

## License

MIT
