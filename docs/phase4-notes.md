# Phase 4: Chromaphane studio

## Workflow

1. Switch to **Chromaphane**, import an image, and choose the picture size,
   pixel pitch, and layer height. Keep pixel pitch at least as large as the
   printer nozzle. Picture adjustments and material settings are saved in
   `.llproj` files.
2. Use the backlit view to inspect predicted transmission or switch to the
   shaded and wire views to inspect the filament bodies.
3. Export a multi-material 3MF or one STL per filament. Import the parts
   together and preserve their shared coordinates. Match the first and
   regular layer heights to the value used when building the picture.
4. For a single extruder, use the separate swap ZIP, which contains one
   white-backed relief in STL and Prusa-format 3MF plus manual instructions.
   The 3MF includes the height-based changes in the PrusaSlicer 2.9.4 format.
   One colour prints per layer; this cannot reproduce arbitrary per-pixel CMYK.

## Colour model and calibration

The Rust engine solves the box-constrained log-transmission model with a
cached 33³ LUT. Layer counts are quantized, with optional serpentine
Floyd–Steinberg dithering. Feature opening operates on thickness slices
relative to each filament's stack. The labelled lattice uses coincident
triangles with opposite winding at shared interfaces. Limits are 48 million
voxels and 6 million triangles; use a coarser pixel pitch or fewer layers to
reduce a large job.

The wizard exports four rows of patches, one for each process filament.
Print the wedge at the chosen layer height and photograph it square-on with
even backlighting. Mark its bounds with cyan at the top and the zero-layer
patches at the left. The fit uses linear RGB relative to the per-row
white-only patch. The white backing itself is not fitted by the wizard.

## Verification and limits

- Native tests cover constrained solves, calibrated transmission, layer
  cleanup, shared interfaces, and watertight colour bodies.
- WASM tests build colour bodies and inspect generic, Bambu/Orca, and Prusa
  archives, alongside the 10 existing monochrome mesh goldens.
- The browser built five watertight bodies for the built-in colour sample and
  generated wedge STL ZIP, multi-material 3MF, and single-extruder ZIP downloads.
- Bambu Studio 2.9.2 CLI opened all three 3MF variants. A Bambu-format round
  trip preserved one assembly, both named parts, their colours and slots 1–2.
  Native OrcaSlicer and PrusaSlicer runs and slicer CLI coverage in CI are
  still pending.
- Archive checks do not replace slicing or a physical print. Verify material
  slots, layer height, and supported regions in the slicer preview before
  printing. Colour depends on the specific filament, camera, and backlight.
