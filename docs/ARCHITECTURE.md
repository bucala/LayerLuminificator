# LayerLuminificator: Architecture and Implementation Plan

Status: proposal (pre-implementation)
Scope: answers section 5 of the project specification. It covers the technology stack, the mesh generation pipeline, the repository layout, and a phased roadmap.
Reference product: [Lithophane Maker Desktop](https://americanfilament.us/products/lithophane-maker-desktop). It supports flat, curved, light box (including 5-sided), sphere/moon, night light, lamp, silhouette, heart/circle shapes, and color lithophanes / chromaphanes. Our generator set should reach parity with that list.

---

## 1. Technology stack and architecture decision

### 1.1 Decision

| Layer | Choice | Why |
|---|---|---|
| App shell (Windows, Linux, Android) | **Tauri v2** | One project builds MSI/NSIS, AppImage/deb/rpm, and Android APK/AAB. Installers are small because it uses the system webview. Rust is native, so the engine can also run natively later. macOS/iOS come almost for free. |
| Web / PWA | **The same frontend built with Vite + `vite-plugin-pwa`** | The UI and engine are identical, and the PWA host is just a different build target. Workbox precaches the WASM so it works offline. |
| UI | **React + TypeScript (strict)**, Radix UI primitives, Tailwind CSS with design tokens, Zustand + Immer for state | Mature, accessible primitives. Tokens make the low-saturation CAD look easy to keep consistent. |
| 3D viewport | **Three.js via react-three-fiber**, WebGL2 baseline (WebGPU renderer is optional later) | WebGL2 works in WebView2, WebKitGTK, Android WebView, and browsers. WebGPU support is still uneven on Linux and Android webviews. |
| Geometry and image engine | **Rust crates compiled to WebAssembly** (`wasm-bindgen`), run in a **Web Worker pool** | Fast, deterministic, unit-testable with `cargo test`. The same crates can be linked natively into the Tauri host later. |
| Robust booleans (accessory parts only) | **Manifold (`manifold-3d` official WASM build)** in the engine worker | Manifold guarantees manifold output for unions and differences. We only need it for low-poly accessories (spokes, collars, feet, clips, housings). The high-poly relief never needs booleans (see 2.5). |
| Shared types | `serde` + `tsify` (or `ts-rs`) codegen, plus Zod schemas on the TS side | One source of truth for parameter types. Zod validates project files and drives auto-generated parameter forms. |
| Packaging and CI | pnpm workspaces + Cargo workspace, GitHub Actions matrix (windows, ubuntu, android, web) | Every platform builds on every PR from day one. |

### 1.2 Alternatives considered

- **Electron**: no Android target, large installers. Rejected.
- **Flutter**: good mobile UI, but custom 3D viewports and GLSL shaders are immature compared with Three.js. Web performance for 1M+ triangle scenes is weaker. Rejected.
- **Capacitor + PWA only**: covers Android and web, but desktop needs a second shell. Tauri covers all targets with one shell.
- **Godot / Unity**: excellent 3D, but form-heavy parameter UI is awkward, and web builds are large. Rejected.
- **Pure TypeScript engine**: workable, but Rust gives 2-5x faster tight loops, SIMD, and a native fast path. The engine is the core asset, so it is worth it.

### 1.3 Runtime architecture

```
┌──────────────────────────── UI thread ────────────────────────────┐
│ React UI (panels, editor, bottom sheets)   Three.js viewport       │
│        │  Zustand store (params, project)        ▲ BufferGeometry  │
│        ▼                                          │ (transferred)   │
│  engine-client: job DAG + cache + cancellation ───┘                │
└────────┬───────────────────────────────────────────────────────────┘
         │ postMessage (Comlink), transferable ArrayBuffers
┌────────▼──────────────── Worker pool (N = cores − 1) ─────────────┐
│ ll-wasm (Rust): image pipeline, heightfield, sheet meshing,         │
│                 color solver, validation, STL/3MF writers           │
│ manifold-3d (WASM): accessory booleans                              │
└────────┬───────────────────────────────────────────────────────────┘
         │ PlatformAdapter (TS interface)
┌────────▼────────────────────┐   ┌──────────────────────────────────┐
│ Tauri host: fs/dialog/share │   │ Web host: File System Access API, │
│ plugins, (later) native     │   │ OPFS, download fallback,          │
│ engine backend via commands │   │ File Handling API (PWA)           │
└─────────────────────────────┘   └──────────────────────────────────┘
```

Two seams keep platforms swappable:

- `EngineBackend` (`wasm-workers` now, `tauri-native` later): the same request/response types either way.
- `PlatformAdapter`: `openImage()`, `saveFile(bytes, name, mime)`, `saveZip()`, `loadSettings()`, `saveSettings()`, `share()` (Android), `openProject()`.

Offline-first: there are no network calls in the app. The Tauri CSP blocks remote origins, and the PWA precaches all assets.

Cross-origin isolation (COOP/COEP) enables `SharedArrayBuffer` and is set via Tauri response headers and PWA host headers. The engine **does not require it**: without it, workers return transferable buffers instead of writing into shared memory.

---

## 2. Mathematical and mesh generation pipeline

### 2.1 Conventions

- Units are millimetres. Parameters are `f64`; GPU and export buffers are `f32`.
- World space is **Z-up, right-handed** (slicer convention). The viewport rotates to Three.js Y-up only for display.
- Triangles wind **counter-clockwise seen from outside**, so facet normals point outward.
- Each pipeline stage is a pure function of (inputs, params). The job DAG caches each stage by a hash of its params, so moving the gamma slider re-runs only the stages after "tone".

### 2.2 Image preprocessing (crate `ll-image`)

The browser decodes images (`createImageBitmap` with `imageOrientation: 'from-image'` for EXIF rotation; JPEG/PNG/WebP). The result goes to the worker as RGBA8.

1. **Geometric edits**: crop (with aspect lock), rotate (90° steps plus free angle with bilinear sampling), mirror.
2. **Resample to the print grid.** Pitch `p` defaults to nozzle/2 and is clamped to 0.1-0.2 mm for lithophanes. Grid size is `W = round(width_mm / p) + 1`, `H = round(height_mm / p) + 1`. Downsampling uses an area (box) filter to avoid aliasing; upsampling uses bilinear (Lanczos optional).
3. **Linear luminance.** Decode sRGB to linear, then `Y = 0.2126 R + 0.7152 G + 0.0722 B`. Working in linear light matters because a backlit print *emits* light in proportion to transmittance. Matching transmittance to linear luminance is what makes the print look right.
4. **Tone.** `v = clamp((Y − 0.5)·contrast + 0.5 + brightness)`, then `v = v^γ`, then `v = C(v)`. `C` is a user curve: monotone cubic (Fritsch-Carlson) through control points, baked into a 4096-entry LUT.
5. **Smoothing and sharpening.** Separable Gaussian with `σ_px = σ_mm / p`, kernel radius `⌈3σ_px⌉`. Optional unsharp mask `v += k·(v − G_σs * v)`. Smoothing removes single-pixel spikes that print as zits.
6. **Thickness mapping** (dark pixel = thick, bright pixel = thin):
   - *Linear mode:* `t = t_max − v·(t_max − t_min)`.
   - *Beer-Lambert mode (default):* `T(t) = e^(−α t)`, with `α = ln(1/ε) / TD` and `ε = 0.01` (TD is taken as the thickness at which transmission drops to 1%; `ε` is a profile constant that calibration can refine). Target `T* = T(t_max) + v·(T(t_min) − T(t_max))`, then `t = −ln(T*) / α`. This makes perceived brightness linear in image luminance, instead of crushing the shadows the way linear mode does.
7. **Masks** (for borders, hanging holes, silhouettes, heart/circle shapes) live as a node-level signed distance field `d(i,j)` in mm, alongside the thickness field.

Output: `HeightField { w, h, pitch, thickness: Vec<f32>, sdf: Option<Vec<f32>> }`.

The editor preview uses the **same Rust pipeline** at a reduced size (long side about 512 px, a few ms), so the preview always matches the export.

### 2.3 Surface parameterisation (crate `ll-mesh`)

All relief shapes share one builder. A generator only supplies a reference surface:

```rust
pub trait Surface {
    /// (u, v) in [0,1]^2 → point on the reference (back) surface
    fn point(&self, u: f64, v: f64) -> DVec3;
    /// unit normal pointing toward the relief side
    fn normal(&self, u: f64, v: f64) -> DVec3;
    fn wraps_u(&self) -> bool;          // 360° cylinder, frustum, sphere
    fn row_samples(&self, v: f64) -> Option<usize>; // sphere: per-latitude count
}
```

| Shape | `point(u, v)` |
|---|---|
| Flat | `(u·Wmm, 0, v·Hmm)` (printed vertically by default) |
| Curved arc (angle Θ, radius R) | `(R sin φ, R cos φ, v·Hmm)` with `φ = (u − ½)·Θ` |
| Cylinder / frustum lampshade | `r(v) = r_bot + v·(r_top − r_bot)`, `φ = 2πu`, wraps |
| Sphere (equirectangular) | `θ = θ_top + v·(θ_open − θ_top)`, `φ = 2πu`, wraps, per-row sample count |

Relief vertex: `P = S(u,v) + n(u,v) · t(u,v)`. The relief can face outward or inward. Inward relief requires `t_max < R_min`, which the parameter schema validates.

### 2.4 Indexed mesh data structures

```rust
pub struct Mesh {
    pub positions: Vec<f32>,   // xyz interleaved
    pub indices:   Vec<u32>,   // 3 per triangle, CCW outward
    pub thickness: Vec<f32>,   // per-vertex, for the heatmap / backlight shader
    pub part_id:   u16,        // multi-part / multi-material assignment
}
pub struct Assembly { pub parts: Vec<Part> }   // Part = Mesh + name + material slot
```

**Sheet builder (watertight by construction):**

1. **Relief layer:** vertex `(i, j)` gets index `j·W + i`. With `wraps_u`, column `W` aliases column `0`, so there is no seam and no duplicated vertices. Each grid quad splits along the diagonal whose endpoints have the smaller thickness difference. This follows ridges and reduces stair-stepping.
2. **Back layer:** the back is smooth, so it doesn't need full resolution. It is built from a full-resolution **boundary ring** (the same boundary vertex count as the relief) plus a **coarse interior**. The interior cell is about 5 mm, or finer where curvature requires chord error < 0.01 mm. Ring and interior are stitched with zipper (two-polyline merge) triangulation, or with constrained Delaunay (`spade` crate) when holes exist. This roughly halves the triangle count.
3. **Walls:** each boundary edge `(k, k+1)` of the relief connects to the matching back edge as one quad (two triangles), reusing existing vertices. No new vertices means no cracks.
4. **Masks and cutouts:** marching squares on `sdf` runs over the relief grid. Interior cells give 2 triangles. Boundary cells use the case table, with vertices interpolated to the exact contour crossing, so silhouettes are smooth instead of staircased. The extracted polylines become the wall loops. Holes are inner loops with reversed winding.
5. **Sphere rows:** each latitude row has `n(v) = ⌈2π R sin θ / p⌉` vertices, and adjacent rows are stitched with zipper strips. This avoids the extreme oversampling of equirectangular images near the poles. The top pole is a solid cap (relief fades to a constant over a small angle) closed by a fan to a pole vertex on each layer.

**Invariants,** checked by `ll-core::validate` in tests and before every export (O(n) hash map):

- Every undirected edge is used by exactly 2 triangles, with opposite orientation (2-manifold and consistent winding).
- No zero-area triangles (area > 1e-10 mm²) and no duplicate faces.
- Euler characteristic matches the expected genus (flat: χ = 2; each hanging hole lowers χ by 2).
- Signed volume > 0 (outward normals).
- No self-intersections: guaranteed by the construction constraints (`t_min > 0`; `t_max < R` for inward relief; the mask contour offset ≥ one pitch from the frame). A BVH triangle-triangle check runs in CI on golden fixtures, not on every export.

**Normals:**

- Export: STL facet normals are computed at write time, `n = normalize((b − a) × (c − a))`. 3MF needs no normals.
- Preview: relief vertex normals come from the heightfield gradient (central differences mapped through the surface Jacobian), which is cheaper and smoother than face accumulation. Walls and back use flat shading (`dFdx`/`dFdy` in the shader), so creases stay sharp without duplicating vertices.

**Triangle budget.** Relief is `2·(W−1)·(H−1)`, plus about 4·(W+H) for walls, plus a few thousand for the back. Example: 150 × 100 mm at 0.15 mm pitch gives about 1.33M triangles. The UI shows the estimate live, and warns above a device-dependent cap (`navigator.deviceMemory` on Android).

**Optional decimation:** `meshopt` simplification with error < ¼ of the layer height, boundary-locked, re-validated afterwards. Flat regions such as borders collapse heavily.

### 2.5 Accessories without booleans where possible

| Feature | Technique |
|---|---|
| Borders and frames | Thickness override in the heightfield domain (border cells get `border_thickness`) |
| Hanging holes | Circles in `sdf` plus a reinforcing annulus with thickness override |
| Lampshade top/bottom rings, flanges | Extra grid rows with constant / larger thickness |
| Spider spokes and hub, sphere collar (E14/E27 shade ring, puck seat), curved-litho feet/ledge, night-light clip, light box housing, posts, LED channel, diffuser cover | Procedural low-poly primitives, fused or cut with **Manifold**. Generators emit a small CSG plan; the worker runs it. |

Manifold union with the relief is fast, because the relief only touches the accessory at a narrow band.

### 2.6 Chromaphane (CMYKW) model (crate `ll-color`)

**Optical model.** Per channel `c ∈ {R,G,B}`:

```
T_c = T_W,c(t_W) · Π_{f∈{C,M,Y,K}} exp(−α_{f,c} · t_f)
```

Each filament profile stores an absorption vector `α_f ∈ R³` (mm⁻¹).

- **Initial value** from TD and the swatch colour: `α_{f,c} = (ln(1/ε)/TD_f) · (1 − lin(c_{f,c}) + η)`, normalised so the strongest channel equals `ln(1/ε)/TD_f`. `η` is a small scattering loss.
- **Calibration** (recommended): print a step-wedge test (0..N layers of each filament on the white base). Photograph it on the backlight next to a reference strip, then fit `α_{f,c}` by linear regression of `ln I_c` against thickness. The fitted values are stored as a user profile.

**Solve per colour.** The target is `T*_c = s·lin(sRGB_c)`, where exposure `s` maps image white to `T_W` (the brightest achievable). In log space the model is linear:

```
A t = d,   d_c = −ln(T*_c / T_W,c) ≥ 0,   A = [α_C α_M α_Y α_K] (3×4)
min ‖A t − d‖² + μ·(t_C + t_M + t_Y) + λ‖t‖²   s.t. 0 ≤ t_f ≤ t_max,f
```

`μ` is the grey-component-replacement (GCR) strength: it pushes neutral darkening into K. There are four box-constrained variables, so the solver enumerates active sets exactly (≤ 16 cases). A **33³ LUT** over RGB is precomputed once per profile, so per-pixel cost is a trilinear lookup.

**Quantisation.** Layers print horizontally, so each `t_f` snaps to multiples of the layer height `h`. Floyd-Steinberg error diffusion in thickness space prevents banding. Pixel pitch for chromaphanes is ≥ nozzle diameter (default 0.4 mm), not the 0.1-0.2 mm lithophane pitch, because each region has to be printable.

**Geometry: a 2.5-D labelled voxel lattice.**

- Each pixel column is a stack of layers labelled by filament. The configurable order runs from the viewing face (on the bed) toward the light: Y, M, C, K, then the White backing/diffuser.
- **Cleanup:** a per-layer morphological opening removes features smaller than the nozzle width and diagonal-only contacts. This is a printability need, and it also removes non-manifold edge cases.
- **Surface extraction:** for each label, emit faces between label `f` and anything else on the shared integer lattice. Neighbouring bodies get bit-identical coincident faces, and every body is closed.
- **Coplanar merge:** flat regions merge into polygons and are re-triangulated with constrained Delaunay, keeping all boundary vertices so no T-junctions appear. Each body is then validated like any other mesh.

**Output modes:**

- *Multi-material (AMS / multi-tool):* one 3MF with one object per filament and pre-assigned slots, or a ZIP of per-colour STLs.
- *Single-extruder swap (luminance mode):* true per-pixel CMYK cannot be printed with manual swaps, because one Z-layer would need several colours. This mode instead generates a single relief plus a colour-change-height schedule written into the 3MF/slicer config, the way HueForge does. The UI states this limitation clearly.

### 2.7 Export (crate `ll-export`)

- **Binary STL:** 80-byte header, `u32` count, then 50 bytes per triangle (about 50 MB per 1M triangles). Written in streamed 4 MB chunks. Multi-part output is a ZIP (deflate) with one STL per part plus `print-notes.md`.
- **3MF:** OPC package with `[Content_Types].xml`, `_rels/.rels`, and `3D/3dmodel.model` (core spec plus the Materials extension's `basematerials` with `displaycolor`), streamed into the ZIP.
  - Bambu Studio / OrcaSlicer: `Metadata/model_settings.config` and `project_settings.config` for extruder/filament slot assignment, plus print hints.
  - PrusaSlicer: `Metadata/Slic3r_PE.config` and `Slic3r_PE_model.config`.
  - These vendor files are validated by opening them in each slicer's CLI in CI (Phase 4).
- **Slicer hints:** a per-generator recommendation table, for example 100% infill or wall loops 999, vertical orientation for flat/curved, Arachne vs classic wall generator, speed caps, and brim for tall vertical prints. It is emitted as Markdown plus embedded 3MF metadata.

### 2.8 Threading strategy (no UI blocking at 1M+ triangles)

1. **Two-tier preview.**
   - *Live tier:* the viewport renders a pre-built grid (for example 512×512) displaced **on the GPU** by the thickness texture in the vertex shader, following the same `Surface` formulas ported to GLSL. Slider changes only re-upload a small texture. Target latency < 50 ms.
   - *Final tier:* the full-resolution mesh is built in workers, debounced (300 ms idle) or on demand, and swapped in when ready.
2. **Parallel meshing.**
   - The grid is split into row bands, one per worker. Vertex indices are a pure function of `(layer, i, j)`, so each band writes its slice with no merge or remap pass. Walls and back go to one extra task.
   - With `SharedArrayBuffer`, workers write straight into one shared buffer. Without it, they return transferables, and the client concatenates them with `TypedArray.set`, which costs about 10 ms per 1M triangles.
3. **Cancellation:** every job carries a generation number. Stale results are dropped. A job running over 2 s when superseded gets its worker terminated and respawned (WASM compile is cached via `WebAssembly.Module` transfer).
4. **Memory:** an f32/u32 1M-triangle mesh is about 18 MB. Export streams instead of building the whole file in memory. On Android, the cap is lowered and the native backend (Phase 6) is offered.
5. **GPU:** `BufferGeometry` uses `Uint32` indices. Above about 3M triangles the viewport shows a decimated LOD and keeps the full mesh only for export.

Performance budgets (to verify in Phase 1 on reference hardware):

| Workload | Desktop | Mid-range Android |
|---|---|---|
| Live preview update | < 50 ms | < 100 ms |
| 1M-triangle final mesh | < 1.5 s | < 5 s |
| 1M-triangle binary STL write | < 0.5 s | < 2 s |

### 2.9 Backlight simulator shader

- **Per fragment:** thickness `t` comes from a vertex attribute (final tier) or a texture (live tier). Transmission is `T_c = exp(−α_c t)` using the active filament profile.
- **Subsurface diffusion:** PLA scatters strongly, so `t` is sampled at 8 Poisson-disc offsets (radius ≈ 0.5-1 mm in surface space) and the transmitted light is averaged. This matches the soft look of real prints.
- **Light colour:** the CCT slider (2700 K to 6500 K) feeds a precomputed table of Planck locus → CIE XYZ → linear sRGB values, normalised to equal luminance. Output is `L_out = E_led · T + ambient_front · albedo · (1 − T)`, followed by ACES tone mapping. Two toggles are provided: backlit and front-lit (unlit look).
- **Chromaphane:** an RGBA thickness texture (C, M, Y, K) plus a constant white layer feeds the product formula from 2.6.
- **Other modes:** a thickness heatmap (a perceptually uniform colormap with a legend in mm), wireframe (barycentric-coordinate shader, so no line geometry), and a plain grey matcap.

---

## 3. Repository structure and module boundaries

```
LayerLuminificator/
├─ apps/
│  ├─ desktop-mobile/             # Tauri v2 host (Windows, Linux, Android)
│  │  ├─ src-tauri/
│  │  │  ├─ src/                  # host setup, plugins, (later) native engine commands
│  │  │  ├─ capabilities/         # fs/dialog/share permissions per platform
│  │  │  ├─ gen/android/          # generated Android project (committed)
│  │  │  └─ tauri.conf.json       # CSP, COOP/COEP headers, bundle targets
│  │  └─ index.ts                 # mounts packages/app with the Tauri PlatformAdapter
│  └─ web/                        # PWA host: manifest, service worker, hosting headers
├─ packages/
│  ├─ app/                        # React application (shared by all hosts)
│  │  └─ src/
│  │     ├─ layout/               # desktop 3-pane, mobile bottom-sheet, breakpoints
│  │     ├─ features/
│  │     │  ├─ generators/        # schema-driven parameter panels per shape
│  │     │  ├─ image-editor/      # crop, rotate, tone curve, preview
│  │     │  ├─ calibration/       # filament/printer profiles, step-wedge wizard
│  │     │  ├─ chromaphane/       # colour studio UI
│  │     │  └─ export/            # STL/3MF/ZIP, slicer hint view
│  │     ├─ state/                # Zustand stores, project (de)serialisation
│  │     └─ ui/                   # design tokens, Radix-based components
│  ├─ viewport/                   # r3f scene, camera controls, LOD, render modes
│  ├─ shaders/                    # GLSL: displacement, backlight, heatmap, wireframe
│  ├─ engine-client/              # EngineBackend, worker pool, job DAG cache, wasm loader
│  ├─ engine-worker/              # worker entry: ll-wasm + manifold-3d CSG executor
│  ├─ platform/                   # PlatformAdapter interface + tauri/ and web/ impls
│  ├─ schemas/                    # Zod schemas (+ generated TS types from Rust)
│  └─ profiles/                   # built-in filament/printer/slicer presets (JSON)
├─ crates/
│  ├─ ll-core/                    # math, HeightField, Mesh, Assembly, validation
│  ├─ ll-image/                   # preprocessing pipeline (2.2)
│  ├─ ll-mesh/                    # Surface trait, sheet builder, marching squares, stitching, decimation
│  ├─ ll-color/                   # CMYKW model, solver, LUT, dithering, voxel lattice
│  ├─ ll-generators/              # flat, curved, lightbox, sphere, nightlight, lampshade, silhouette, chromaphane
│  ├─ ll-export/                  # STL, 3MF, ZIP, slicer configs
│  └─ ll-wasm/                    # wasm-bindgen facade (the only crate that knows about JS)
├─ tools/
│  └─ llgen/                      # Node CLI on the production worker code: batch + golden tests
├─ fixtures/                      # test images, golden mesh hashes, calibration samples
├─ docs/                          # this document, ADRs, user guide
├─ Cargo.toml  pnpm-workspace.yaml  package.json  rust-toolchain.toml
└─ .github/workflows/             # ci.yml (matrix), release.yml (signed artifacts)
```

Boundary rules:

- The `crates/*` (except `ll-wasm`) have no I/O, no JS, and no threading. Each is a pure function from params to data, so they are testable with `cargo test` and property tests (`proptest`: random params must always produce valid manifolds).
- `packages/app` never imports Tauri or browser file APIs directly. It goes only through `PlatformAdapter`.
- `packages/viewport` takes `BufferGeometry`/textures and render options only. It knows nothing about generators.
- **Adding a generator** means a Rust `Generator` impl, a Zod schema, a preset entry, and (optionally) a GLSL `Surface` function. The panel UI is generated from the schema.
- Project files (`.llproj`) are ZIPs holding the original image, `project.json` (versioned schema with migrations), and the profiles used.

---

## 4. Phased development roadmap

Each phase ends with validator-clean exports, green CI on all targets, and at least one physical test print per new shape.

**Phase 0: Foundations (about 2 weeks)**
- Monorepo, toolchains, lint/format, the GitHub Actions matrix (Windows, Ubuntu, Android build, web build) from day one.
- Tauri shell running the React app; web host; WASM build with `wasm-pack`; worker pool with Comlink.
- `ll-core` Mesh plus validator, golden-test harness (`tools/llgen`).
- Spikes:
  - COOP/COEP plus `SharedArrayBuffer` in WebView2, WebKitGTK, and Android WebView.
  - `manifold-3d` inside the worker.
  - WebGL2 performance with a 1M-triangle mesh on a low-end Android device.

**Phase 1: MVP (about 5-6 weeks)**
- Image import and core editor: crop/aspect lock, rotate, mirror, brightness/contrast/gamma, Gaussian smoothing, grayscale preview.
- Thickness mapping (linear and Beer-Lambert), basic white-PLA TD profile, nozzle/pitch settings.
- **Flat lithophane** (border, hanging holes) and **curved lithophane** (arc angle, radius, bottom ledge/feet).
- Two-tier preview, **backlight shader** with 2700K/6500K, heatmap and wireframe modes, orbit/pan/zoom.
- **Binary STL** export plus slicer hints. Desktop 3-pane layout.
- Exit: the 150×100 mm @ 0.15 mm benchmark meets the budgets in 2.8 and slices cleanly in Bambu Studio, OrcaSlicer, and PrusaSlicer.

**Phase 2: Shapes I and workflow (about 4 weeks)**
- **Lampshade** (cylinder/frustum, rings), **silhouette / custom cutout** (alpha or threshold, marching squares, offset border, heart/circle presets), **night light** (shield plus parameterised clip).
- Tone curve editor, edge sharpening, profile manager (custom TD, nozzle, layer height), project save/load, single-material 3MF.

**Phase 3: Shapes II (about 4 weeks)**
- **Sphere / moon lamp:** latitude-row meshing, pole cap, collar presets for E14/E27 shade rings and puck lights.
- **Light box:** front panel, housing with LED channel and posts, diffuser cover; 4/5-sided variants.
- Lampshade spider/harp spokes (Manifold CSG). Multi-part ZIP and multi-object 3MF.

**Phase 4: Chromaphane studio (about 5-6 weeks)**
- CMYKW model, active-set solver, LUT, dithering, voxel-lattice geometry, morphological cleanup.
- Step-wedge calibration wizard; chromaphane preview shader.
- **Multi-material 3MF** with Bambu/Orca/Prusa slot assignment (CLI-verified in CI), per-colour STL ZIP, single-extruder swap mode.

**Phase 5: Platform packaging (about 3-4 weeks)**
- Android: bottom-sheet UI, touch sliders, full-screen preview, memory caps, share intent, signed AAB.
- PWA: offline precache, install prompt, File Handling API, OPFS project storage.
- Desktop: MSI/NSIS, AppImage/deb/rpm, code signing, Tauri updater (optional and off by default, to respect offline-first).

**Phase 6: Performance and polish (ongoing)**
- `tauri-native` engine backend (rayon-parallel, used when present).
- Decimation defaults, WebGPU renderer option, accessibility audit, i18n, user guide.

### Key risks and mitigations

| Risk | Mitigation |
|---|---|
| WebKitGTK (Linux) WebGL/WASM performance, or cross-origin isolation gaps | Engine runs without SAB; Phase 0 spike; native backend fallback in Phase 6 |
| Android memory limits at 1M+ triangles | Device-aware caps, streamed export, decimation, native backend |
| Vendor 3MF config formats change | Isolated per-slicer writers, CLI round-trip tests in CI, core-spec 3MF always valid on its own |
| Colour accuracy of CMYK prints varies by filament brand | Calibration wizard with fitted `α`; ship conservative presets |
| Boolean robustness for accessories | Manifold for all booleans; heightfield-domain techniques for everything on the relief |
