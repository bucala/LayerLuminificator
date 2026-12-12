//! Linear-light CMYKW optics and an indexed, shared-lattice chromaphane mesh.

mod image;
mod lattice;
mod optics;

#[cfg(test)]
mod tests;

use ll_core::Mesh;
use ll_image::ImageAdjust;
use serde::Deserialize;
use std::fmt;

pub use optics::transmission;

const MAX_PIXELS: usize = 4_000_000;

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    C,
    M,
    Y,
    K,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Cmyk<T> {
    pub c: T,
    pub m: T,
    pub y: T,
    pub k: T,
}

impl<T> Cmyk<T> {
    fn as_array(&self) -> [&T; 4] {
        [&self.c, &self.m, &self.y, &self.k]
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Filament {
    pub name: String,
    pub color: String,
    pub td_mm: f64,
    pub alpha_mm: Option<[f64; 3]>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChromaParams {
    pub width_mm: f64,
    pub height_mm: f64,
    pub pixel_mm: f64,
    pub layer_height_mm: f64,
    pub image: ImageAdjust,
    pub filaments: Cmyk<Filament>,
    pub white: Filament,
    pub white_mm: f64,
    pub max_mm: Cmyk<f64>,
    pub gcr: f64,
    pub regularization: f64,
    pub exposure: f64,
    pub dither: bool,
    pub order: [Channel; 4],
    pub min_feature_mm: f64,
    pub border_mm: f64,
}

impl ChromaParams {
    fn check_optics(&self) -> Result<(), ChromaError> {
        check_range(self.layer_height_mm, 0.04, 0.3, "layerHeightMm")?;
        check_range(self.white_mm, 0.2, 3.0, "whiteMm")?;
        for f in self.filaments.as_array().into_iter().chain([&self.white]) {
            check_range(f.td_mm, 0.1, 50.0, "filament tdMm")?;
            let s = f.color.as_bytes();
            if s.len() != 7 || s[0] != b'#' || !s[1..].iter().all(u8::is_ascii_hexdigit) {
                return Err(ChromaError("filament color must be #rrggbb"));
            }
            for a in f.alpha_mm.into_iter().flatten() {
                check_range(a, 0.0, 50.0, "filament alphaMm")?;
            }
        }
        Ok(())
    }

    fn check_geometry(&self) -> Result<(), ChromaError> {
        self.check_optics()?;
        check_range(self.width_mm, 10.0, 400.0, "widthMm")?;
        check_range(self.height_mm, 10.0, 400.0, "heightMm")?;
        check_range(self.pixel_mm, 0.2, 2.0, "pixelMm")?;
        check_range(self.border_mm, 0.0, 20.0, "borderMm")?;
        check_range(self.min_feature_mm, 0.0, 3.0, "minFeatureMm")?;
        let seen = self.order.iter().fold(0, |mask, &c| mask | 1 << c as usize);
        if seen != 15 {
            return Err(ChromaError(
                "order must contain each CMYK channel exactly once",
            ));
        }
        Ok(())
    }

    fn white_layers(&self) -> u8 {
        (self.white_mm / self.layer_height_mm + 1e-10).round() as u8
    }

    fn layer_limits(&self) -> [u8; 4] {
        self.max_mm
            .as_array()
            .map(|&t| (t / self.layer_height_mm + 1e-10).floor() as u8)
    }
}

fn check_range(v: f64, lo: f64, hi: f64, field: &'static str) -> Result<(), ChromaError> {
    if (lo..=hi).contains(&v) {
        Ok(())
    } else {
        Err(ChromaError(field))
    }
}

#[derive(Clone, Copy, Debug)]
pub struct ChromaError(&'static str);

impl fmt::Display for ChromaError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "invalid chromaphane input or limit exceeded: {}", self.0)
    }
}

impl std::error::Error for ChromaError {}

pub struct ChromaBody {
    pub name: &'static str,
    pub color: String,
    pub mesh: Mesh,
}

pub struct ChromaGrid {
    pub width: usize,
    pub height: usize,
    pixel_x: f64,
    pixel_y: f64,
}

pub struct PreparedChroma {
    grid: ChromaGrid,
    rgb: Vec<[f32; 3]>,
}

pub struct ChromaLattice {
    pub grid: ChromaGrid,
    /// Planar C,M,Y,K layer counts, row 0 at the top.
    pub layers: Vec<u8>,
}

pub fn prepare_chroma(
    rgba: &[u8],
    width: usize,
    height: usize,
    params: &ChromaParams,
) -> Result<PreparedChroma, ChromaError> {
    params.check_geometry()?;
    check_range(params.gcr, 0.0, 2.0, "gcr")?;
    check_range(params.regularization, 0.0, 1.0, "regularization")?;
    check_range(params.exposure, 0.05, 1.0, "exposure")?;
    for &t in params.max_mm.as_array() {
        check_range(t, 0.0, 3.0, "maxMm")?;
    }
    image::prepare(rgba, width, height, params)
}

pub fn solve_chroma(prepared: PreparedChroma, params: &ChromaParams) -> ChromaLattice {
    optics::solve(prepared, params)
}

/// Use explicit layers, bypassing the picture solver and opening (e.g. for calibration).
pub fn explicit_lattice(
    layers: Vec<u8>,
    width: usize,
    height: usize,
    params: &ChromaParams,
) -> Result<ChromaLattice, ChromaError> {
    params.check_geometry()?;
    if layers.len() != pixel_count(width, height)? * 4 {
        return Err(ChromaError("layer buffer does not match the grid"));
    }
    Ok(ChromaLattice {
        grid: ChromaGrid {
            width,
            height,
            pixel_x: params.pixel_mm,
            pixel_y: params.pixel_mm,
        },
        layers,
    })
}

pub fn mesh_chroma(
    lattice: &ChromaLattice,
    params: &ChromaParams,
) -> Result<(Vec<ChromaBody>, u8), ChromaError> {
    params.check_geometry()?;
    lattice::mesh(lattice, params)
}

fn pixel_count(w: usize, h: usize) -> Result<usize, ChromaError> {
    w.checked_mul(h)
        .filter(|n| (1..=MAX_PIXELS).contains(n))
        .ok_or(ChromaError("grid dimensions"))
}
