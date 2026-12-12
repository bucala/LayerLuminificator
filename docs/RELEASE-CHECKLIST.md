# Release checklist

Local builds and smoke tests are not a published release. Rerun the gates on the
actual candidate before distribution.

## Local evidence

| Area | Checked |
| --- | --- |
| Engine and web build | Rust workspace tests on the engine, TypeScript workspace tests and types, ten golden mono meshes, and production PWA build |
| Windows | Unsigned debug MSI and NSIS bundles built; installation was not tested |
| Android | Signed ARM64 AAB verified with a disposable key before the share change; a later x86-64 debug APK opened the system share chooser and exposed a readable 3MF in the emulator |
| PWA | Cold offline navigation restored a saved chromaphane browser copy with the server stopped; install prompt and OS launch queue tested with simulated events |
| Slicers | Two-part 3MF fixture exercised locally in OrcaSlicer 2.5.3, PrusaSlicer 2.9.4 and Bambu Studio 2.9.2; no full slice or physical print |
| Accessibility | axe reported no violations in the checked desktop and expanded narrow states; keyboard focus and selection followed arrow keys and End in the preview control |
| Large viewport | A 280 mm sample at 0.18 mm pitch displayed a 128,930-triangle preview. The browser produced a 164,066,584-byte STL whose header retained all 3,281,330 triangles |

## Before distribution

- [ ] Run hosted CI on the candidate, including Linux AppImage, deb and rpm packaging and the native slicer smoke job. Install and open the resulting Windows and Linux packages on clean systems.
- [ ] Sign and verify the current Windows and Android release artifacts with production credentials. Install and exercise the current Android candidate on a physical device, including large models and opening a shared export in a receiving app.
- [ ] Install the production PWA in a supported browser, open a `.llproj` from the operating system, and repeat the workflow offline.
- [ ] Slice representative mono, accessory, multicolour, and single-extruder outputs. Verify the filament-change schedule in a native slicer, print representative models, and test calibration with a real wedge photo.
- [ ] Test keyboard and screen-reader workflows beyond the automated audit, including focus order and access to the 3D viewport controls.

## Remaining roadmap

- Optional `tauri-native` engine with Rayon and WASM fallback; measure it on Linux and Android.
- Error-bounded, boundary-locked and revalidated mesh decimation. The current viewer instead selects a separately built coarse tier at three million triangles; this does not bound build memory or stream the full export.
- Android build memory limits and true incremental export for large models.
- Optional WebGPU renderer, localization, and an opt-in updater. Automatic updates are not enabled.
