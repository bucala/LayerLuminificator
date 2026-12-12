# LayerLuminificator user guide

LayerLuminificator turns a picture into a 3D-printable model that reveals the
image when lit from behind. Processing stays on your device.

## Make your first lithophane

1. In **Edit** on a phone, or in the left panel on desktop, open a picture.
   You can also use **Sample** to try the workflow without importing a file.
2. Select **Lithophane** and start with **Flat**. Set the width and leave
   automatic height enabled to preserve the crop's proportions. Use the crop
   handles, rotation, and tone settings to compose the picture.
3. Select your nozzle, layer height, and filament profile in **Print & export**.
   The transmission distance (TD) describes how much light passes through the
   filament. Start with the supplied White PLA profile if you don't have a
   measured value.
4. Inspect **Backlit** and **Thickness**. Check that the darkest areas have
   enough detail and that the model fits your printer's bed.
5. Use **Refine now** if automatic refinement is off. Wait for the full mesh
   to finish, then choose **3MF** or **STL**. Check that validation reports
   **watertight**. Even if a dense model only shows a coarse preview, export
   uses the full mesh.
6. Open the export in your slicer. Use the **Slicer settings** hints as a
   starting point, then check orientation, supports, walls and layer count
   for your printer. Print a small sample before committing to a large model.

Curved panels, lampshades, night lights, sphere lamps and light boxes have
additional fit settings. Check clearances against your actual hardware. For
multi-part STL ZIPs, extract the files before importing them. The ZIP also
contains print notes.

## Make a colour print

1. Choose **Chromaphane**. Set the printer's layer height, picture size, and
   pixel pitch. Start with a pixel pitch at least as wide as the nozzle.
2. Set the swatches and transmission values for your actual filaments. For a
   measured profile, export the calibration wedge, print it with the same
   filaments and layer height, and follow the
   [calibration instructions](phase4-notes.md#colour-model-and-calibration).
3. Match the selected slicer when exporting a multi-material 3MF. Use its
   preview to confirm each part's filament slot. If using the STL ZIP, import
   the parts as one assembly and preserve their shared coordinates.
4. Use identical first-layer and regular layer heights. For a printer with
   one extruder, use **Export single-extruder ZIP** and follow its filament
   change schedule. This is an approximation, not per-pixel CMYK.

Screen previews estimate transmission, not the exact colour of a physical
print. The backlight, camera, material and print settings all affect the result.

## Keep, share, and reopen your work

- **Save project** creates a `.llproj` archive containing the source picture
  and settings. Keep it if you expect to change the model later. A mesh export
  alone cannot restore your edits.
- The web app can keep one **browser copy** in supported browsers. Saving
  another overwrites that copy. Download `.llproj` backups before clearing
  site data or switching browsers.
- For offline web use, load the app online first so the browser can cache its
  assets. Install it from the browser if that option is available.
- On Android, **Share** opens the system chooser with the generated model.
  Use **Export** to save a file instead.

## Troubleshooting

- **The model takes too long or is too large:** increase the pitch or reduce
  the dimensions. The viewer limits displayed meshes to three million
  triangles; an available coarse view stays visible while the export keeps
  the full geometry. This display limit does not reduce build memory.
- **Colour layers or a layer change are missing:** check the file format, the
  filament slots, and the layer height in the slicer. Use the print notes to
  place manual changes if your slicer does not load them from 3MF.
- **Keyboard navigation:** use Tab to move between controls. In a segmented
  group, use the arrow keys to select an option, or Home and End to jump to
  its first or last option.
