//! JavaScript bindings. This is the only crate that knows about wasm-bindgen;
//! everything below it is plain Rust.

use ll_core::{Mesh, validate};
use ll_generators::{LithophaneParams, build_mesh, demo_image, prepare_fields_with_alpha};
use ll_image::{LumaImage, luminance_from_rgba};
use serde::Serialize;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(start)]
pub fn start() {
    console_error_panic_hook::set_once();
}

#[wasm_bindgen]
extern "C" {
    // Available in browsers, workers and Node; only called from exported functions.
    #[wasm_bindgen(js_namespace = performance, js_name = now)]
    fn perf_now() -> f64;
}

#[wasm_bindgen(js_name = engineVersion)]
pub fn engine_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

fn js_err(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

fn luma(data: &[u16], width: usize, height: usize) -> Result<LumaImage, JsError> {
    LumaImage::new(width, height, data.to_vec())
        .ok_or_else(|| JsError::new("luminance buffer does not match its dimensions"))
}

/// Linear luminance (`Y · 65535`) from RGBA8 sRGB pixels; alpha composites over white.
#[wasm_bindgen(js_name = luminanceFromRgba)]
pub fn luminance_from_rgba_js(
    rgba: &[u8],
    width: usize,
    height: usize,
) -> Result<Vec<u16>, JsError> {
    luminance_from_rgba(rgba, width, height)
        .map(|img| img.data)
        .ok_or_else(|| JsError::new("pixel buffer does not match its dimensions"))
}

#[wasm_bindgen]
pub struct LumaBuffer {
    width: usize,
    height: usize,
    data: Vec<u16>,
}

#[wasm_bindgen]
impl LumaBuffer {
    #[wasm_bindgen(getter)]
    pub fn width(&self) -> usize {
        self.width
    }

    #[wasm_bindgen(getter)]
    pub fn height(&self) -> usize {
        self.height
    }

    #[wasm_bindgen(js_name = takeData)]
    pub fn take_data(&mut self) -> Vec<u16> {
        std::mem::take(&mut self.data)
    }
}

impl From<LumaImage> for LumaBuffer {
    fn from(img: LumaImage) -> Self {
        Self {
            width: img.width,
            height: img.height,
            data: img.data,
        }
    }
}

/// Area-weighted downscale so the longer side is at most `max_side`.
#[wasm_bindgen(js_name = downscaleLuminance)]
pub fn downscale_luminance(
    data: &[u16],
    width: usize,
    height: usize,
    max_side: usize,
) -> Result<LumaBuffer, JsError> {
    Ok(luma(data, width, height)?.downscale_to(max_side).into())
}

/// Built-in sample picture (linear luminance) shown before an import.
#[wasm_bindgen(js_name = demoImage)]
pub fn demo_image_js(width: usize, height: usize) -> Result<LumaBuffer, JsError> {
    if width < 2 || height < 2 || width * height > 1 << 24 {
        return Err(JsError::new("demo image size out of range"));
    }
    Ok(demo_image(width, height).into())
}

/// Result of a lithophane build. Each `take*` call moves its buffer out, so the
/// data is copied into JS memory once and then freed on the Rust side.
#[wasm_bindgen]
pub struct LithophaneBuild {
    positions: Vec<f32>,
    indices: Vec<u32>,
    thickness: Vec<f32>,
    processed: Vec<u8>,
    grid_width: usize,
    grid_height: usize,
    processed_width: usize,
    processed_height: usize,
    image_ms: f64,
    mesh_ms: f64,
}

#[wasm_bindgen]
impl LithophaneBuild {
    #[wasm_bindgen(js_name = triangleCount)]
    pub fn triangle_count(&self) -> usize {
        self.indices.len() / 3
    }
    #[wasm_bindgen(getter, js_name = gridWidth)]
    pub fn grid_width(&self) -> usize {
        self.grid_width
    }
    #[wasm_bindgen(getter, js_name = gridHeight)]
    pub fn grid_height(&self) -> usize {
        self.grid_height
    }
    #[wasm_bindgen(getter, js_name = processedWidth)]
    pub fn processed_width(&self) -> usize {
        self.processed_width
    }
    #[wasm_bindgen(getter, js_name = processedHeight)]
    pub fn processed_height(&self) -> usize {
        self.processed_height
    }
    #[wasm_bindgen(getter, js_name = imageMs)]
    pub fn image_ms(&self) -> f64 {
        self.image_ms
    }
    #[wasm_bindgen(getter, js_name = meshMs)]
    pub fn mesh_ms(&self) -> f64 {
        self.mesh_ms
    }
    #[wasm_bindgen(js_name = takePositions)]
    pub fn take_positions(&mut self) -> Vec<f32> {
        std::mem::take(&mut self.positions)
    }
    #[wasm_bindgen(js_name = takeIndices)]
    pub fn take_indices(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.indices)
    }
    #[wasm_bindgen(js_name = takeThickness)]
    pub fn take_thickness(&mut self) -> Vec<f32> {
        std::mem::take(&mut self.thickness)
    }
    #[wasm_bindgen(js_name = takeProcessed)]
    pub fn take_processed(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.processed)
    }
}

/// Builds a lithophane from a luminance image and `LithophaneParams` (camelCase object).
/// `alpha` (`a · 65535`, same size as the image) enables the transparency outline.
#[wasm_bindgen(js_name = buildLithophane)]
pub fn build_lithophane(
    data: &[u16],
    width: usize,
    height: usize,
    params: JsValue,
    alpha: Option<Vec<u16>>,
) -> Result<LithophaneBuild, JsError> {
    let params: LithophaneParams = serde_wasm_bindgen::from_value(params).map_err(js_err)?;
    let img = luma(data, width, height)?;
    let alpha = alpha
        .map(|a| {
            LumaImage::new(width, height, a)
                .ok_or_else(|| JsError::new("alpha buffer does not match the image"))
        })
        .transpose()?;
    let t0 = perf_now();
    let fields = prepare_fields_with_alpha(&img, alpha.as_ref(), &params).map_err(js_err)?;
    let t1 = perf_now();
    let mesh = build_mesh(&fields, &params).map_err(js_err)?;
    let t2 = perf_now();
    Ok(LithophaneBuild {
        positions: mesh.positions,
        indices: mesh.indices,
        thickness: mesh.thickness,
        processed: fields.processed,
        grid_width: fields.width,
        grid_height: fields.height,
        processed_width: fields.processed_width,
        processed_height: fields.processed_height,
        image_ms: t1 - t0,
        mesh_ms: t2 - t1,
    })
}

#[wasm_bindgen]
pub struct ChromaBuild {
    lattice: ll_color::ChromaLattice,
    bodies: Vec<ll_color::ChromaBody>,
    white_layers: u8,
    image_ms: f64,
    solve_ms: f64,
    mesh_ms: f64,
}

#[wasm_bindgen]
impl ChromaBuild {
    #[wasm_bindgen(getter, js_name = gridWidth)]
    pub fn grid_width(&self) -> usize {
        self.lattice.grid.width
    }

    #[wasm_bindgen(getter, js_name = gridHeight)]
    pub fn grid_height(&self) -> usize {
        self.lattice.grid.height
    }

    #[wasm_bindgen(getter, js_name = whiteLayers)]
    pub fn white_layers(&self) -> u8 {
        self.white_layers
    }

    #[wasm_bindgen(getter, js_name = bodyCount)]
    pub fn body_count(&self) -> usize {
        self.bodies.len()
    }

    #[wasm_bindgen(getter, js_name = imageMs)]
    pub fn image_ms(&self) -> f64 {
        self.image_ms
    }

    #[wasm_bindgen(getter, js_name = solveMs)]
    pub fn solve_ms(&self) -> f64 {
        self.solve_ms
    }

    #[wasm_bindgen(getter, js_name = meshMs)]
    pub fn mesh_ms(&self) -> f64 {
        self.mesh_ms
    }

    #[wasm_bindgen(js_name = bodyName)]
    pub fn body_name(&self, index: usize) -> Option<String> {
        self.bodies.get(index).map(|b| b.name.to_owned())
    }

    #[wasm_bindgen(js_name = bodyColor)]
    pub fn body_color(&self, index: usize) -> Option<String> {
        self.bodies.get(index).map(|b| b.color.clone())
    }

    #[wasm_bindgen(js_name = takeBodyPositions)]
    pub fn take_body_positions(&mut self, index: usize) -> Vec<f32> {
        self.bodies
            .get_mut(index)
            .map(|b| std::mem::take(&mut b.mesh.positions))
            .unwrap_or_default()
    }

    #[wasm_bindgen(js_name = takeBodyIndices)]
    pub fn take_body_indices(&mut self, index: usize) -> Vec<u32> {
        self.bodies
            .get_mut(index)
            .map(|b| std::mem::take(&mut b.mesh.indices))
            .unwrap_or_default()
    }

    #[wasm_bindgen(js_name = takeLayers)]
    pub fn take_layers(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.lattice.layers)
    }
}

fn finish_chroma(
    lattice: ll_color::ChromaLattice,
    params: &ll_color::ChromaParams,
    image_ms: f64,
    solve_ms: f64,
) -> Result<ChromaBuild, JsError> {
    let start = perf_now();
    let (bodies, white_layers) = ll_color::mesh_chroma(&lattice, params).map_err(js_err)?;
    Ok(ChromaBuild {
        lattice,
        bodies,
        white_layers,
        image_ms,
        solve_ms,
        mesh_ms: perf_now() - start,
    })
}

#[wasm_bindgen(js_name = buildChromaphane)]
pub fn build_chromaphane(
    rgba: &[u8],
    width: usize,
    height: usize,
    params: JsValue,
) -> Result<ChromaBuild, JsError> {
    let params = serde_wasm_bindgen::from_value(params).map_err(js_err)?;
    let t0 = perf_now();
    let image = ll_color::prepare_chroma(rgba, width, height, &params).map_err(js_err)?;
    let t1 = perf_now();
    let lattice = ll_color::solve_chroma(image, &params);
    finish_chroma(lattice, &params, t1 - t0, perf_now() - t1)
}

#[wasm_bindgen(js_name = buildChromaLattice)]
pub fn build_chroma_lattice(
    layers: Vec<u8>,
    grid_width: usize,
    grid_height: usize,
    params: JsValue,
) -> Result<ChromaBuild, JsError> {
    let params = serde_wasm_bindgen::from_value(params).map_err(js_err)?;
    let lattice =
        ll_color::explicit_lattice(layers, grid_width, grid_height, &params).map_err(js_err)?;
    finish_chroma(lattice, &params, 0.0, 0.0)
}

#[wasm_bindgen(js_name = chromaTransmission)]
pub fn chroma_transmission(params: JsValue, layers: &[u8]) -> Result<Vec<f32>, JsError> {
    let params = serde_wasm_bindgen::from_value(params).map_err(js_err)?;
    ll_color::transmission(&params, layers).map_err(js_err)
}

/// Binary STL with facet normals.
#[wasm_bindgen(js_name = writeStl)]
pub fn write_stl(positions: &[f32], indices: &[u32], header: &str) -> Result<Vec<u8>, JsError> {
    check_buffers(positions.len(), indices.len())?;
    let vertices = (positions.len() / 3) as u32;
    if indices.iter().any(|&i| i >= vertices) {
        return Err(JsError::new("index out of range"));
    }
    Ok(ll_export::write_binary_stl(positions, indices, header))
}

fn check_buffers(positions: usize, indices: usize) -> Result<(), JsError> {
    if !positions.is_multiple_of(3) || !indices.is_multiple_of(3) {
        return Err(JsError::new("buffer lengths must be multiples of 3"));
    }
    Ok(())
}

/// Returns a `ValidationReport` object (camelCase fields).
#[wasm_bindgen(js_name = validateMesh)]
pub fn validate_mesh(positions: Vec<f32>, indices: Vec<u32>) -> Result<JsValue, JsError> {
    check_buffers(positions.len(), indices.len())?;
    let thickness = vec![0.0; positions.len() / 3];
    let report = validate(&Mesh {
        positions,
        indices,
        thickness,
    });
    // json_compatible maps `None` to `null` (not `undefined`), matching the TS schema.
    report
        .serialize(&serde_wasm_bindgen::Serializer::json_compatible())
        .map_err(js_err)
}

/// Single-object 3MF package (millimetres, deflate-compressed).
#[wasm_bindgen(js_name = write3mf)]
pub fn write_3mf(positions: &[f32], indices: &[u32], title: &str) -> Result<Vec<u8>, JsError> {
    check_buffers(positions.len(), indices.len())?;
    let vertices = (positions.len() / 3) as u32;
    if indices.iter().any(|&i| i >= vertices) {
        return Err(JsError::new("index out of range"));
    }
    let meta = ll_export::ThreeMfMeta {
        title,
        application: "LayerLuminificator",
    };
    Ok(ll_export::write_3mf(positions, indices, &meta))
}

/// Collects files and writes them as one deflate-compressed ZIP.
#[wasm_bindgen]
#[derive(Default)]
pub struct ArchiveWriter {
    entries: Vec<(String, Vec<u8>)>,
}

#[wasm_bindgen]
impl ArchiveWriter {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn add(&mut self, name: String, data: Vec<u8>) {
        self.entries.push((name, data));
    }

    pub fn finish(&self) -> Vec<u8> {
        let entries: Vec<ll_export::ZipEntry> = self
            .entries
            .iter()
            .map(|(name, data)| ll_export::ZipEntry { name, data })
            .collect();
        ll_export::write_zip(&entries)
    }
}

/// Files of a ZIP archive; `take` moves each one out.
#[wasm_bindgen]
pub struct ArchiveReader {
    entries: Vec<(String, Vec<u8>)>,
}

#[wasm_bindgen]
impl ArchiveReader {
    #[wasm_bindgen(getter)]
    pub fn length(&self) -> usize {
        self.entries.len()
    }

    pub fn name(&self, index: usize) -> Option<String> {
        self.entries.get(index).map(|e| e.0.clone())
    }

    pub fn take(&mut self, index: usize) -> Option<Vec<u8>> {
        self.entries
            .get_mut(index)
            .map(|e| std::mem::take(&mut e.1))
    }
}

#[wasm_bindgen(js_name = readArchive)]
pub fn read_archive(bytes: &[u8]) -> Result<ArchiveReader, JsError> {
    ll_export::read_zip(bytes)
        .map(|entries| ArchiveReader { entries })
        .map_err(js_err)
}

struct ThreeMfPart {
    name: String,
    color: Option<String>,
    positions: Vec<f32>,
    indices: Vec<u32>,
}

impl ThreeMfPart {
    fn mesh(&self) -> ll_export::ThreeMfObject<'_> {
        ll_export::ThreeMfObject {
            name: &self.name,
            positions: &self.positions,
            indices: &self.indices,
        }
    }
}

/// Collects parts and attachments for a 3MF package.
#[wasm_bindgen]
#[derive(Default)]
pub struct ThreeMfBuilder {
    parts: Vec<ThreeMfPart>,
    files: Vec<(String, Vec<u8>)>,
}

#[wasm_bindgen]
impl ThreeMfBuilder {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn add(
        &mut self,
        name: String,
        positions: Vec<f32>,
        indices: Vec<u32>,
    ) -> Result<(), JsError> {
        self.add_part(name, None, positions, indices)
    }

    #[wasm_bindgen(js_name = addColored)]
    pub fn add_colored(
        &mut self,
        name: String,
        color: String,
        positions: Vec<f32>,
        indices: Vec<u32>,
    ) -> Result<(), JsError> {
        self.add_part(name, Some(color), positions, indices)
    }

    #[wasm_bindgen(js_name = addFile)]
    pub fn add_file(&mut self, name: String, data: Vec<u8>) {
        self.files.push((name, data));
    }

    fn add_part(
        &mut self,
        name: String,
        color: Option<String>,
        positions: Vec<f32>,
        indices: Vec<u32>,
    ) -> Result<(), JsError> {
        check_buffers(positions.len(), indices.len())?;
        let vertices = (positions.len() / 3) as u32;
        if indices.iter().any(|&i| i >= vertices) {
            return Err(JsError::new("index out of range"));
        }
        self.parts.push(ThreeMfPart {
            name,
            color,
            positions,
            indices,
        });
        Ok(())
    }

    pub fn finish(&self, title: &str) -> Vec<u8> {
        let objects: Vec<_> = self.parts.iter().map(ThreeMfPart::mesh).collect();
        let meta = ll_export::ThreeMfMeta {
            title,
            application: "LayerLuminificator",
        };
        ll_export::write_3mf_objects(&objects, &meta)
    }

    #[wasm_bindgen(js_name = finishVendor)]
    pub fn finish_vendor(&self, title: &str, vendor: &str) -> Result<Vec<u8>, JsError> {
        let vendor = vendor.parse().map_err(js_err)?;
        let parts =
            self.parts
                .iter()
                .map(|part| {
                    let color = part.color.as_deref().ok_or_else(|| {
                        JsError::new("colored 3MF requires a color for every part")
                    })?;
                    Ok(ll_export::ColoredThreeMfObject {
                        mesh: part.mesh(),
                        color,
                    })
                })
                .collect::<Result<Vec<_>, JsError>>()?;
        let files: Vec<_> = self
            .files
            .iter()
            .map(|(name, data)| ll_export::ZipEntry { name, data })
            .collect();
        let meta = ll_export::ThreeMfMeta {
            title,
            application: "LayerLuminificator",
        };
        ll_export::write_colored_3mf(&parts, &meta, vendor, &files).map_err(js_err)
    }
}
