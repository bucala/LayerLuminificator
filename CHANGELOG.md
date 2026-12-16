# Changelog

## Unreleased

### Added

- App settings with a Slovak/English switch for the main interface and light and dark themes. Both preferences are saved locally.

- Chromaphane studio with a CMYKW backlit preview, a printable calibration wedge, and filament profiles. Exports include multi-material 3MF, per-colour STL ZIP, and a single-extruder approximation with a filament-change schedule.
- Installable web app with offline engine assets, one local browser project copy, and `.llproj` opening through supported browsers' File Handling API.
- Android export sharing through the system chooser and optional release AAB signing. Packaging jobs cover Windows MSI and NSIS and Linux AppImage, deb and rpm.
- [User guide](docs/USER-GUIDE.md), [release checklist](docs/RELEASE-CHECKLIST.md), and a CI job for OrcaSlicer and PrusaSlicer 3MF round-trip checks.

### Changed

- Narrow screens use collapsible **Edit** and **Print & export** panels. The camera fits the model in portrait view.
- Android normally uses one mesh worker, with at most two on devices reporting at least 8 GB of memory.
- Segmented controls have accessible group names, visible keyboard focus, and support arrow keys, Home and End.
- The viewer falls back to a coarse mesh above three million triangles when one fits. Export geometry is unchanged.
