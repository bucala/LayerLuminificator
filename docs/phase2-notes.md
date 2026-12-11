# Phase 2 notes: shapes I and workflow

Status: implemented and verified in the browser and with automated tests (see "Verification").
Scope per `docs/ARCHITECTURE.md` §4: lampshade, silhouette/custom cutout, night light, tone
curve, edge sharpening, profile manager, project save/load, single-material 3MF.

## Engine (Rust)

- `ll-image`
  - `curve.rs`: monotone cubic (Fritsch–Carlson) tone curve baked into a LUT, applied
    after gamma on perceptual values.
  - `unsharp_mask` (Gaussian based) with radius in mm, before smoothing.
  - `distance.rs`: exact Euclidean distance transform (Felzenszwalb–Huttenlocher), used to
    offset outlines by the border width.
  - `sample_grid_fill`: resampling with a fill value outside the rotated canvas (alpha
    outside the picture counts as transparent).
- `ll-mesh`
  - `tube.rs`: closed lampshade ring (cylinder or frustum up to 40° taper). Horizontal
    offsets are divided by cos(taper) so both rims stay flat; genus 1 by construction.
  - `cutout.rs`: sheets with arbitrary outlines. Marching squares on a signed distance
    field gives the outline loops (contour points are kept at least 0.02 pitch from grid
    nodes so loops never pinch). Cells at least one pitch inside keep the full-resolution
    relief; the flat band to the outline and the coarse back come from constrained
    Delaunay triangulations, and faces are classified by flooding from the constraint
    edges instead of point-in-polygon tests. That fixed slivers along straight,
    quantised outline runs from earlier versions. Works on flat and arc surfaces; holes in the
    outline become handles (genus). Property test: random unions of discs, flat and
    curved, run 3,000 cases clean before the default was set back to 40.
  - `Mesh::compact` drops unreferenced vertices.
- `ll-generators`
  - `Shape::Lampshade { topDiameterMm, bottomDiameterMm, reliefInside }`: the picture wraps
    the mean circumference, and the border becomes solid rings.
  - `Outline`: `rect` (default), `ellipse`, `heart`, `alpha { threshold, smoothingMm }` and
    `luminance { threshold, keepDark, smoothingMm }`. The mask is offset outward by the
    frame width (minimum 3 pitches). The picture keeps the node count of the rectangular
    sheet; the grid grows outward for the margin.
  - `Shape::NightLight { arcDeg (0 = flat), tabWidthMm, tabHeightMm }`: shield panel with a
    clip tab below, unioned into the outline field so the result is one shell.
  - Outlines exclude lampshades, hanging holes and the stand base (validated with clear
    messages).
- `ll-export`
  - `threemf.rs` + `archive.rs`: single-object 3MF (millimetres), deflate ZIP with ZIP64
    where needed, deterministic output.
  - `read_zip`: stored/deflate entries, ZIP64 sizes, CRC checked, 1 GiB per-entry cap;
    tested against archives from the `zip` crate and against corrupted input.
- `ll-wasm`: `write3mf`, `ArchiveWriter`/`readArchive`, and `buildLithophane(..., alpha?)`.

## App (TypeScript/React)

- Tone curve editor (drag points, double-click to add or remove) and sharpen controls.
- Shape panel: lampshade diameters and relief side, night-light curve and tab size.
  Holes and base are hidden while an outline other than the rectangle or a night light is
  active.
- Outline panel: Rectangle, Oval, Heart, Silhouette (brightness threshold, keep dark or
  bright, smoothing), and Cutout (opacity threshold) when the picture has transparency.
  The worker now keeps the alpha channel (`LumaImageData.alpha`) through downscaling and
  sends it to the engine.
- Printer & filament panel: built-in profiles (white PLA 0.4/0.2 mm, natural PLA, white
  PETG; the TD values are labelled as starting points), custom profiles stored in
  `localStorage`, editable TD, nozzle and layer height, "(modified)" indicator. Picking a
  nozzle sets the pitch to nozzle/2 within 0.1–0.2 mm. Slicer hints use the layer height
  and line width from the profile.
- Projects: `.llproj` is a ZIP with `project.json` (format id + version, parameters,
  printer, the profile in use, light, picture path) and the original picture bytes
  (the built-in sample is stored as `image: null`). `migrateProject` rejects foreign or
  newer files and fills parameters missing from older files with defaults. A profile
  that is missing locally is added to the custom profiles when a project is opened.
- Export panel: 3MF (default) or STL.

## Measured (single thread, Node 24, release WASM, `pnpm --filter @ll/llgen exec tsx src/cli.ts bench`)

| Workload | triangles | image ms | mesh ms | validate ms | STL ms |
|---|---|---|---|---|---|
| flat 150×100 @0.15 | 1,345,200 | 72 | 16 | 60 | 33 |
| curved 150×100 @0.15 | 1,346,640 | 73 | 25 | 59 | 34 |
| heart 150×100 @0.15 | 975,798 | 89 | 36 | 40 | 24 |
| lampshade Ø80×100 @0.15 | 2,251,960 | 116 | 46 | 98 | 56 |

3MF for 900k triangles: 257 ms (Rust test, ignored by default).

## Verification

- `cargo test --workspace --release`, clippy with `-D warnings` and rustfmt all pass, as do
  `pnpm typecheck`, `pnpm test`, `pnpm golden` (9 cases, 3 new: heart-curved,
  nightlight-oval, silhouette-dark; earlier fixtures unchanged), and `prettier --check`.
- Browser (dev server, Factory browser pane), all through the real worker:
  - Lampshade 3.9M tris built in 711 ms, watertight, genus 1. 3MF export 51.9 MB with a
    valid ZIP header.
  - Heart outline: 642,798 tris, mesh 113 ms, watertight, genus 0.
  - Transparent PNG (generated in-page and fed through the real "Open image" path):
    Cutout option appears, 421,604 tris, watertight.
  - Night light with oval outline: 328,584 tris, watertight, holes/base controls hidden.
  - Silhouette (keep dark) on the sample: watertight, genus 1.
  - Project round trip: saved a project (picture, Cutout outline, natural PLA profile,
    0.6 mm nozzle), switched to the sample and other settings, reopened it. The picture,
    outline, profile, nozzle, TD and pitch were all restored, and the mesh was watertight.
    A custom profile saved through the UI appeared in the list and in `localStorage`.
- Screenshots of the pane could not be taken in this session (the pane was not visible),
  so the browser checks above rely on DOM state and the validator, not images.

## Deferred / known limits

- Not re-verified on the desktop (Tauri) or Android builds in this phase. The new
  features only use the existing platform adapters (open/save file), which Phase 1
  verified. On Android the `.llproj` filter depends on how the system picker maps
  extensions.
- Silhouettes can produce several separate pieces (islands) when the threshold splits
  the picture. Each piece is watertight and the export is valid, but there is no warning yet.
- No physical test prints were made for the new shapes. The architecture's exit
  criterion of one print per shape is still open.
- The night-light tab is a plain rectangular tongue. Clip shapes for specific products are not
  modelled.
