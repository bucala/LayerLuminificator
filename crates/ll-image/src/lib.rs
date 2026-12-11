//! Image preprocessing for lithophanes: luminance extraction, geometric edits,
//! resampling onto the print grid, tone adjustments, smoothing and the
//! luminance → thickness mapping.
//!
//! Luminance is stored as linear-light `Y` scaled to `u16`. Tone controls work
//! on the perceptual (sRGB-encoded) value so that "contrast" pivots around a
//! visually middle grey, while the Beer-Lambert mapping targets transmittance
//! proportional to linear luminance.

mod adjust;
mod blur;
mod color;
mod curve;
mod distance;
mod luma;
mod mapping;

pub use adjust::{CropRect, ImageAdjust, sample_grid, sample_grid_fill, tone_grid};
pub use blur::{gaussian_blur, unsharp_mask};
pub use color::{linear_to_srgb, srgb_to_linear};
pub use curve::curve_lut;
pub use distance::distance_to_mask;
pub use luma::{LumaImage, luminance_from_rgba};
pub use mapping::{MappingMode, ThicknessMapping};
