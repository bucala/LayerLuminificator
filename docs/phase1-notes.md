# Phase 1 notes: MVP lithophane pipeline

Status: implemented and verified (see "Verification" below). Scope per `docs/ARCHITECTURE.md` §4:
image import/editor, Beer–Lambert mapping, flat + curved generators, two-tier preview,
backlight shader, heatmap/wireframe, binary STL export, slicer hints.

## Engine (Rust)

- `ll-image`: RGBA→linear luminance (alpha over white), mip-pyramid area resampling
  (trilinear), geometric edits (quarter turns, free rotation, crop, mirror), tone
  (invert/brightness/contrast/gamma on perceptual values), Gaussian blur, and both
  thickness mappings. Beer–Lambert uses a 4096-entry LUT.
- `ll-mesh`: generic `build_sheet` replaces the Phase 0 flat-only builder. One builder
  for every shape: full-resolution relief with thickness-aware quad splits, coarse
  constrained-Delaunay back (`spade`, 5 mm cells, refined by chord error for curves),
  walls reusing both layers' boundary vertices, and circular through-holes. Holes get a
  zipper-stitched annulus between a node patch ring and a sampled rim; each hole adds
  exactly one genus (property-tested, flat and arc, random fields).
- `ll-generators`: flat (upright/lying) and curved (cylindrical arc) lithophanes.
  Frame, up to two hanging holes with flat pads, and a standing base are stamped into
  the relief field; the base extends on both sides (`back_rows` offset). Meshes are
  centred on the bed before export. Demo image for golden tests and first run.
- `ll-export`: binary STL writer (facet normals from winding).
- `ll-core::validate` is now O(n): per-vertex counting-sort buckets instead of one big
  edge sort. 1M-triangle validation dropped from ~600 ms to ~60 ms (bench below).
- `ll-wasm` facade: `luminanceFromRgba`, `downscaleLuminance`, `demoImage`,
  `buildLithophane` (params as camelCase object, returns mesh + processed preview +
  timings), `writeStl`, `validateMesh`.

## App (TypeScript/React)

- Worker `prepareImage` decodes with `createImageBitmap` (EXIF-aware) + `OffscreenCanvas`,
  caps the working copy at 4096 px, and makes a 768 px preview copy. The demo image loads
  on first run.
- Two-tier build pipeline (`packages/app/pipeline.ts`): every edit rebuilds a coarse
  preview (long side ≈ 300 nodes, coalesced so at most one runs); the full-resolution,
  validated mesh builds automatically 700 ms after edits settle, or on demand. Newer
  edits cancel the running final build (worker terminate + respawn).
- `normalizeParams` keeps the picture undistorted: with "fit height" on, the sheet height
  follows the crop; off, the crop is fitted to the picture area.
- UI: crop editor with direct manipulation, tone sliders, shape/frame/holes/base/thickness
  controls, backlight temperature (2200–6500 K) and brightness, backlit/shaded/thickness/
  wireframe modes, export panel with timings, validation, size, material estimate and
  generic slicer hints.
- Backlight shader: `T = exp(−α t)` with α from the transmission distance, CCT→linear RGB
  (Tanner Helland fit), exposure normalised so the thinnest relief reaches the chosen
  brightness, plus a faint front-lit term.

## Measured (single thread, Node 24, Ryzen 9-class, release WASM)

| Workload | image ms | mesh ms | validate ms | STL ms |
|---|---|---|---|---|
| flat 100×75 @0.2 (381k tris) | 33 | 7 | 18 | 10 |
| flat 150×100 @0.15 (1.35M tris) | 76 | 17 | 62 | 37 |
| curved 150×100 @0.15 (1.35M tris) | 75 | 29 | 61 | 39 |
| flat 200×150 @0.1 (6M tris) | 326 | 77 | 294 | 204 |

Budgets from the architecture doc for the 150×100 case: mesh < 1.5 s (17 ms), STL < 0.5 s
(37 ms). In-browser round trip including worker transfer: 152 ms for an 885k-triangle
curved final mesh, 83 ms for a 128k preview.

## Verification

- `cargo test --workspace`: 42 tests (property tests for watertightness/genus on random
  flat and arc sheets with holes and bases).
- `pnpm test`: schemas, engine core (watertight flat + curved + holes through the real
  WASM), worker pool, param derivation.
- Golden fixtures regenerated for the new generators (4 cases incl. curved+base+hole,
  lying+2 holes); `pnpm golden` passes.
- Browser (Chrome): demo image, backlit/shaded/thickness/wire modes, curved switch,
  auto-refine to a watertight 885k-triangle mesh, timings as above. STL export verified
  end-to-end (44.2 MB, 884,048 triangles, header and record count checked).
- Desktop (Tauri/WebView2, Windows): debug build runs the full app at 73 fps on the GPU;
  final mesh 884k tris, watertight, image 40 ms + mesh 15 ms + validation 48 ms.
- Android (Tauri, emulator, Android 17, universal debug APK): app renders the backlit
  preview at 60 fps; preview 127k tris in 104 ms, auto-refine to 884,048 tris in 474 ms
  (image 73 ms + mesh 43 ms), watertight, genus 0. Touch orbit works. State was read
  over the WebView DevTools socket, since `uiautomator` cannot see WebView content.
- Fixed during verification: the web adapter called `showSaveFilePicker` unbound, which
  throws "Illegal invocation" in Chromium; it is now invoked as a `window` method.
- Not covered by automation: the native file pickers (open image, STL save path) were
  exercised through their platform adapters by hand, not in CI.

## Deferred / known limits

- Free rotation is previewed only in the 3D view; the crop editor shows the canvas with
  quarter turns applied.
- Hanging holes require a locally flat region (enforced: holes stamp their pad to frame
  thickness) and are limited to two, centred near the top edge.
- Preview and final meshes are separate builds; there is no GPU-displacement live tier yet
  (architecture §2.8 item 1). At current speeds the coarse rebuild is fast enough
  (< 100 ms) that this is not missed.
- The luminance decode path in the worker (`createImageBitmap` + `OffscreenCanvas`) is
  exercised indirectly; import of user photos via the file picker is not automated.
