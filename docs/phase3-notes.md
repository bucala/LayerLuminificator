# Phase 3 notes: shapes II

Status: implemented and verified in the browser and with automated tests (see "Verification").
Scope per `docs/ARCHITECTURE.md` §4: sphere / moon lamp, light box, lampshade spider,
multi-part ZIP and multi-object 3MF.

## Sphere / moon lamp (Rust)

- `ll-mesh/src/sphere.rs`: closed shell standing on its bottom opening. Relief rings sit at
  every pitch along the arc with `n = max(8, ⌈2πR·sinφ / pitch⌉)` vertices, so the poles
  are not oversampled. The smooth back uses coarse rings (0.01 mm chord rule). Every ring of
  the profile (outer pole → outer skin → hole → inner skin → inner pole) is joined to the next
  by one zipper routine, which makes the result watertight, genus 0 and a single shell. The
  exact triangle count is checked against the limit before anything is allocated.
- `ll-generators`: `Shape::Sphere { diameterMm, openingDeg, reliefInside, collar }`. The top
  cap and the band above the rim are forced to the frame thickness (border width, at least
  1 mm). `u = 0.5` faces the front (−Y) and the picture is never mirrored on either relief side.
- Collars are a flat flange across the opening, as thick as the frame and flush with the bed:
  E14 29.5 mm, E27 40.5 mm (typical holder sleeves plus 0.5 mm; makers vary), puck =
  diameter + 1 mm, custom = exact. The flange must be at least 3 mm wide.
- The UI derives the picture size: width `π·D`, height `(D/2)(π − opening) − 2·max(border, 1)`
  (`spherePictureSize`, mirrors `sphere_picture_size`); the crop follows that aspect.
- Timing (release, native): 120 mm sphere, 45° opening, E27, 0.15 mm pitch: 3.45 M triangles,
  image 140 ms, mesh 78 ms, validation 134 ms.

## Accessory parts (Manifold, engine worker)

`packages/engine-worker/src/accessories.ts` builds low-poly parts with Manifold after the
Rust lithophane, validates each with our own validator, and lays them out in a row to the
right of the lithophane (10 mm gaps, all on z = 0). Manifold handles are tracked in a scope
and freed even when a step throws. Parts travel in `LithophaneResult.parts`.

- **Light box** (`shape.kind = 'lightBox'`): the picture is an upright flat panel (the engine
  sees `flat`, no base, holes or cutout). The housing has a viewing window with the panel
  edges sitting 2 mm in side and floor grooves (0.3 mm clearance), an optional diffuser
  groove 1.5 mm behind it, two rear corner posts, an optional 11 mm LED strip channel in the
  floor with a cable notch through the back wall. `sides: 5` adds a lid (plate plus two pegs
  that drop into the posts); `sides: 4` leaves the top open. The diffuser is a 1 mm plate.
  Depth below what the grooves, posts and channel need is rejected with a message.
- **Lampshade spider** (`shape.spider`, E14/E27/custom hub hole, 3–6 spokes): a separate
  flat part with a flange that rests on the top rim, a lip that drops into the opening
  (sized from the smallest inner radius, minus clearance), spokes and a hub. Printed flat,
  lip up. A fitting that leaves less than 5 mm between hub and flange is rejected.
  Older projects without `spider` load with `none`.

## Multi-part export

- `ll-export`: `write_3mf_objects` writes one named object and build item per part
  (`write_3mf` wraps it). WASM: `ThreeMfBuilder`.
- Engine: `write3mfParts` and `writeStlZip` (one binary STL per part with unique safe names
  plus `print-notes.md` with the slicer hints).
- Export: with parts, 3MF holds every part as its own object; STL becomes
  `<name>-stl.zip`. A part that fails validation blocks the export. The export panel lists
  each part's triangle count and validation, and the viewport draws parts in grey beside the
  lithophane and frames all of them.

## Verification

- `cargo test --workspace --release`, `cargo clippy --workspace --all-targets -D warnings`,
  `cargo fmt --check`: pass (sphere unit tests, a 40-case proptest, collar presets).
- `pnpm -r test`: 45 tests pass, including light box (5- and 4-sided), spider, rejections,
  multi-part 3MF object count and STL ZIP names. `pnpm golden`: 10 cases incl. `sphere-e14`.
- Browser (dev server): light box shows housing, lid and diffuser as watertight parts and
  the STL button becomes "Export STL ZIP"; lampshade with E27 spider adds a watertight
  spider; a 120 mm sphere builds 1.95 M triangles watertight with genus 0, and the puck
  collar rebuilds cleanly.

## Known limits

- The triangle estimate under the shape panel uses the flat-sheet formula and overstates
  spheres (2.56 M estimated vs 1.95 M built for the default sphere).
- Hole sizes for lamp fittings are typical values; the hints tell users to measure.
- Light box panels with a frame narrower than the 2 mm groove show the groove edge.
