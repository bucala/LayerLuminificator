//! JavaScript bindings. This is the only crate that knows about wasm-bindgen;
//! everything below it is plain Rust.

use ll_core::{HeightField, Mesh, validate};
use serde::Serialize;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(start)]
pub fn start() {
    console_error_panic_hook::set_once();
}

#[wasm_bindgen(js_name = engineVersion)]
pub fn engine_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Mesh buffers handed to JavaScript. Each `take*` call moves its buffer out,
/// so the data is copied into JS memory once and then freed on the Rust side.
#[wasm_bindgen]
pub struct MeshBuffers {
    positions: Vec<f32>,
    indices: Vec<u32>,
    thickness: Vec<f32>,
}

#[wasm_bindgen]
impl MeshBuffers {
    #[wasm_bindgen(js_name = triangleCount)]
    pub fn triangle_count(&self) -> usize {
        self.indices.len() / 3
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
}

impl From<Mesh> for MeshBuffers {
    fn from(m: Mesh) -> Self {
        Self {
            positions: m.positions,
            indices: m.indices,
            thickness: m.thickness,
        }
    }
}

fn grid_size(length_mm: f64, pitch: f64) -> Result<usize, JsError> {
    if !(length_mm.is_finite() && length_mm > 0.0 && pitch.is_finite() && pitch > 0.0) {
        return Err(JsError::new("dimensions and pitch must be positive"));
    }
    Ok(((length_mm / pitch).round() as usize).max(1) + 1)
}

fn check_thickness(t_min: f64, t_max: f64) -> Result<(), JsError> {
    if !(t_min > 0.0 && t_max > t_min && t_max.is_finite()) {
        return Err(JsError::new("thickness range must satisfy 0 < min < max"));
    }
    Ok(())
}

/// Normalised luminance test pattern: concentric rings modulated by a
/// horizontal gradient. Exercises both smooth gradients and sharp detail.
fn test_pattern(i: usize, j: usize, w: usize, h: usize) -> f32 {
    let (x, y) = (i as f64 / (w - 1) as f64, j as f64 / (h - 1) as f64);
    let (dx, dy) = (x - 0.5, (y - 0.5) * (h as f64 / w as f64));
    let r = (dx * dx + dy * dy).sqrt();
    let rings = 0.5 + 0.5 * (r * std::f64::consts::TAU * 8.0).cos();
    (rings * (0.25 + 0.75 * x)) as f32
}

/// Flat sheet from a synthetic pattern. Used for pipeline and performance spikes.
#[wasm_bindgen(js_name = buildTestSheet)]
pub fn build_test_sheet(
    width_mm: f64,
    height_mm: f64,
    pitch: f64,
    t_min: f64,
    t_max: f64,
) -> Result<MeshBuffers, JsError> {
    check_thickness(t_min, t_max)?;
    let (w, h) = (grid_size(width_mm, pitch)?, grid_size(height_mm, pitch)?);
    let luma = HeightField::from_fn(w, h, pitch, |i, j| test_pattern(i, j, w, h))
        .map_err(|e| JsError::new(&e.to_string()))?;
    let t = luma.luminance_to_thickness_linear(t_min as f32, t_max as f32);
    let mesh = ll_mesh::flat_sheet(&t).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(mesh.into())
}

/// Flat sheet from a normalised luminance grid (`luma.len() == w * h`, row-major, 0 = black).
#[wasm_bindgen(js_name = buildSheetFromLuma)]
pub fn build_sheet_from_luma(
    luma: Vec<f32>,
    w: usize,
    h: usize,
    pitch: f64,
    t_min: f64,
    t_max: f64,
) -> Result<MeshBuffers, JsError> {
    check_thickness(t_min, t_max)?;
    let field = HeightField::new(w, h, pitch, luma).map_err(|e| JsError::new(&e.to_string()))?;
    let t = field.luminance_to_thickness_linear(t_min as f32, t_max as f32);
    let mesh = ll_mesh::flat_sheet(&t).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(mesh.into())
}

/// Returns a `ValidationReport` object (camelCase fields).
#[wasm_bindgen(js_name = validateMesh)]
pub fn validate_mesh(positions: Vec<f32>, indices: Vec<u32>) -> Result<JsValue, JsError> {
    if !positions.len().is_multiple_of(3) || !indices.len().is_multiple_of(3) {
        return Err(JsError::new("buffer lengths must be multiples of 3"));
    }
    let thickness = vec![0.0; positions.len() / 3];
    let report = validate(&Mesh {
        positions,
        indices,
        thickness,
    });
    // json_compatible maps `None` to `null` (not `undefined`), matching the TS schema.
    report
        .serialize(&serde_wasm_bindgen::Serializer::json_compatible())
        .map_err(|e| JsError::new(&e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pattern_stays_normalised() {
        for (i, j) in [(0, 0), (50, 20), (99, 39)] {
            let v = test_pattern(i, j, 100, 40);
            assert!((0.0..=1.0).contains(&v));
        }
    }

    #[test]
    fn grid_size_rounds_to_nodes() {
        assert_eq!(grid_size(100.0, 0.2).ok(), Some(501));
    }
}
