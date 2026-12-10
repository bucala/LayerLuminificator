# Phase 0 spike results

Measured on 2026-12-10 on the development machine: Windows 11, 16 CPU threads, NVIDIA RTX 4060. Android checks ran on the `Medium_Phone` emulator (Android 17, WebView 145, 4 vCPUs, host GPU). **No physical Android device and no Linux machine were tested yet.**

## 1. Cross-origin isolation (`SharedArrayBuffer`)

| Host | Cross-origin isolated | SharedArrayBuffer | WASM SIMD |
|---|---|---|---|
| Chrome (Vite dev server, COOP/COEP headers) | yes | yes | yes |
| Tauri / WebView2 (Windows), headers from `tauri.conf.json` | yes | yes | yes |
| Tauri / Android WebView (emulator) | **no** | **no** | yes |
| Tauri / WebKitGTK (Linux) | not tested | not tested | not tested |

**Decision:** keep the engine independent of `SharedArrayBuffer`, as planned in ARCHITECTURE.md §2.8. Workers return transferable buffers everywhere, and shared memory stays an optional fast path. Android WebView ignores Tauri's custom response headers, so it can never be relied on there. Verify WebKitGTK in CI and on a Linux machine during Phase 1.

## 2. Manifold (`manifold-3d` 4.0) inside the engine worker

| Host | WASM load | cube − sphere | relief (120k tris) + tab union | Our validator agrees |
|---|---|---|---|---|
| Node 24 (vitest) | — | ok | ok | yes |
| Chrome | 54 ms | 16 ms | 202 ms | yes |
| Tauri / WebView2 | 32 ms | 17 ms | 199 ms | yes |
| Tauri / Android emulator | 263 ms | 96 ms | 595 ms | yes |

**Decision:** Manifold is confirmed for accessory booleans. It is loaded lazily (dynamic import), so the 600 KB WASM costs nothing until a generator needs CSG. The union time is dominated by converting the relief mesh. Phase 3 should only fuse accessories onto the relief when a shared boundary cannot be built directly.

## 3. Engine throughput (WASM, single worker)

`pnpm --filter @ll/llgen bench`, Node 24, median of 3 runs. The current Phase 0 builder uses a full-resolution back face, so triangle counts are about 2× what Phase 1's coarse back will produce.

| Sheet | Triangles | Mesh build | Copy out of WASM | Validation |
|---|---|---|---|---|
| 100×75 mm @ 0.2 | 753,500 | 8 ms | 2 ms | 94 ms |
| 150×100 mm @ 0.15 | 2,674,668 | 33 ms | 8 ms | 350 ms |
| 200×150 mm @ 0.1 | 12,014,000 | 133 ms | 31 ms | 1,637 ms |

In-app round trips (request → mesh drawn, including worker transfer and validation):

| Host | 753k tris | 2.67M tris | 12M tris |
|---|---|---|---|
| Chrome | 336 ms | 440 ms | 2.1 s |
| Tauri / WebView2 | 287 ms | — | — |
| Android emulator | 2.3 s (validation 1.2 s) | — | — |

**Findings:**
- Mesh generation is far inside the 1.5 s / 1M-triangle budget. **Validation is the slow step** (about 10× the build). For Phase 1, the live preview will skip validation and run it on export, and the sort-based edge check will be replaced with a cheaper grid-aware check for height-field meshes.
- The "copy out of WASM" step is a real copy (Rust `Vec` → JS typed array). It stays small, but Phase 1 can write directly into a JS-owned buffer if needed.

## 4. Rendering

- 12M flat-shaded triangles render on the RTX 4060 (WebGL2, ANGLE/D3D11) without errors. The frame-rate probe reported 70 fps in headless Chrome and the Tauri window. These are not reliable vsync measurements, so treat them as "interactive", not as a benchmark.
- The Android emulator draws 753k triangles at 60 fps through the host GPU. **A real low-end Android device is still untested** and is the main open performance risk.

## 5. Android packaging

- `tauri android init` and `tauri android build --debug --apk` work (aarch64 and x86_64).
- Android 15+ warned that the native library is not 16 KB page-aligned (NDK r26 default). Fixed in `apps/desktop-mobile/src-tauri/build.rs`, which passes `-Wl,-z,max-page-size=16384` for Android targets (a `.cargo/config.toml` in the Tauri dir was not picked up by `tauri android build`). Verified: all LOAD segments report `0x4000` alignment, `zipalign -c -P 16` passes, and a clean install shows no compatibility dialog. Google Play requires 16 KB alignment.
- The WebView draws edge-to-edge under the status bar. `#root` now pads with `env(safe-area-inset-*)`.

## Open items carried into Phase 1

1. Linux / WebKitGTK: run the desktop CI job and test once on a real machine (WebGL, workers, WASM, COOP/COEP).
2. Physical low-end Android device: viewport FPS and memory with 1M+ triangles.
3. Cheaper validation path for height-field meshes; live preview without validation.
4. Commit `pnpm-lock.yaml` and confirm the GitHub Actions matrix is green (the workflow has not run yet).
