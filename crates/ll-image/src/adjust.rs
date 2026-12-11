use serde::Deserialize;

use crate::color::{linear_to_srgb, srgb_to_linear};
use crate::curve::{curve_lut, is_identity};
use crate::luma::{LumaImage, Pyramid};

/// Crop rectangle in normalised coordinates of the rotated canvas.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CropRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Default for CropRect {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            w: 1.0,
            h: 1.0,
        }
    }
}

/// User edits applied to the source picture, in this order: quarter turns,
/// free rotation about the canvas centre (canvas size kept, uncovered corners
/// become white), crop, mirror, then tone.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ImageAdjust {
    pub crop: CropRect,
    /// Clockwise quarter turns, 0-3.
    pub rotate_quarter: u8,
    /// Additional clockwise rotation in degrees.
    pub rotate_deg: f64,
    pub mirror: bool,
    pub invert: bool,
    /// Added to the perceptual value, -1..1.
    pub brightness: f64,
    /// Multiplies the distance from mid grey, 0..4.
    pub contrast: f64,
    /// Exponent on the perceptual value; > 1 darkens mid-tones.
    pub gamma: f64,
    /// Tone curve control points (x, y in `[0, 1]`, perceptual), applied after
    /// gamma. Empty means identity.
    pub curve: Vec<[f64; 2]>,
    /// Unsharp-mask strength; 0 disables sharpening.
    pub sharpen_amount: f64,
    /// Unsharp-mask radius (sigma) in millimetres.
    pub sharpen_radius_mm: f64,
    /// Gaussian smoothing radius (sigma) in millimetres.
    pub smoothing_mm: f64,
}

impl Default for ImageAdjust {
    fn default() -> Self {
        Self {
            crop: CropRect::default(),
            rotate_quarter: 0,
            rotate_deg: 0.0,
            mirror: false,
            invert: false,
            brightness: 0.0,
            contrast: 1.0,
            gamma: 1.0,
            curve: Vec::new(),
            sharpen_amount: 0.0,
            sharpen_radius_mm: 0.5,
            smoothing_mm: 0.0,
        }
    }
}

impl ImageAdjust {
    /// Size of the canvas after quarter turns.
    pub fn canvas_size(&self, width: usize, height: usize) -> (usize, usize) {
        if self.rotate_quarter % 2 == 1 {
            (height, width)
        } else {
            (width, height)
        }
    }

    /// Aspect ratio (width / height) of the cropped region.
    pub fn crop_aspect(&self, width: usize, height: usize) -> f64 {
        let (cw, ch) = self.canvas_size(width, height);
        let c = self.clamped_crop();
        (c.w * cw as f64) / (c.h * ch as f64)
    }

    fn clamped_crop(&self) -> CropRect {
        let x = self.crop.x.clamp(0.0, 1.0);
        let y = self.crop.y.clamp(0.0, 1.0);
        let w = self.crop.w.clamp(1e-4, 1.0 - x).max(1e-4);
        let h = self.crop.h.clamp(1e-4, 1.0 - y).max(1e-4);
        CropRect { x, y, w, h }
    }
}

/// Resamples the picture onto a `gw × gh` node grid and returns linear
/// luminance in `[0, 1]`.
///
/// Grid row 0 is the **bottom** of the picture (mesh space is y-up), column 0
/// the left edge as seen by the viewer. Each node averages the source area it
/// covers (mip-mapped), so downsampling does not alias.
pub fn sample_grid(img: &LumaImage, adjust: &ImageAdjust, gw: usize, gh: usize) -> Vec<f32> {
    sample_grid_fill(img, adjust, gw, gh, 1.0)
}

/// [`sample_grid`] with a chosen value (in `[0, 1]`) for canvas corners left
/// uncovered by the free rotation; alpha masks use 0 so they stay transparent.
pub fn sample_grid_fill(
    img: &LumaImage,
    adjust: &ImageAdjust,
    gw: usize,
    gh: usize,
    fill: f32,
) -> Vec<f32> {
    assert!(gw >= 2 && gh >= 2);
    let pyramid = Pyramid::new(img.clone());
    let (sw, sh) = (pyramid.width() as f64, pyramid.height() as f64);
    let (cw, ch) = {
        let (a, b) = adjust.canvas_size(img.width, img.height);
        (a as f64, b as f64)
    };
    let crop = adjust.clamped_crop();
    let (sin, cos) = (-adjust.rotate_deg.to_radians()).sin_cos();

    // Source pixels covered by one grid step; the free rotation does not change it.
    let footprint = (crop.w * cw / (gw - 1) as f64).max(crop.h * ch / (gh - 1) as f64);

    let mut out = Vec::with_capacity(gw * gh);
    for j in 0..gh {
        // j = 0 is the bottom row of the output → bottom of the crop.
        let ny = 1.0 - j as f64 / (gh - 1) as f64;
        for i in 0..gw {
            let mut nx = i as f64 / (gw - 1) as f64;
            if adjust.mirror {
                nx = 1.0 - nx;
            }
            // Canvas pixel coordinates.
            let px = (crop.x + nx * crop.w) * cw;
            let py = (crop.y + ny * crop.h) * ch;
            // Undo the free rotation about the canvas centre.
            let (dx, dy) = (px - cw * 0.5, py - ch * 0.5);
            let rx = cw * 0.5 + dx * cos - dy * sin;
            let ry = ch * 0.5 + dx * sin + dy * cos;
            if rx < 0.0 || ry < 0.0 || rx > cw || ry > ch {
                out.push(fill);
                continue;
            }
            // Undo quarter turns (clockwise) to source coordinates.
            let (sx, sy) = match adjust.rotate_quarter % 4 {
                0 => (rx, ry),
                1 => (ry, sh - rx),
                2 => (sw - rx, sh - ry),
                _ => (sw - ry, rx),
            };
            out.push(pyramid.sample(sx, sy, footprint) / 65535.0);
        }
    }
    out
}

/// Converts linear luminance to perceptual values and applies invert,
/// brightness, contrast, gamma and the tone curve. Output is clamped to `[0, 1]`.
pub fn tone_grid(linear: &mut [f32], adjust: &ImageAdjust) {
    let (b, c, g) = (
        adjust.brightness as f32,
        adjust.contrast.max(0.0) as f32,
        adjust.gamma.clamp(0.05, 20.0) as f32,
    );
    let identity = b == 0.0 && c == 1.0 && g == 1.0;
    for v in linear.iter_mut() {
        let mut p = linear_to_srgb(*v);
        if adjust.invert {
            p = 1.0 - p;
        }
        if !identity {
            p = ((p - 0.5) * c + 0.5 + b).clamp(0.0, 1.0);
            p = p.powf(g);
        }
        *v = p.clamp(0.0, 1.0);
    }
    if !is_identity(&adjust.curve) {
        const N: usize = 4096;
        let lut = curve_lut(&adjust.curve, N);
        for v in linear.iter_mut() {
            let x = *v * N as f32;
            let k = (x as usize).min(N - 1);
            let f = x - k as f32;
            *v = lut[k] * (1.0 - f) + lut[k + 1] * f;
        }
    }
}

/// Linear light of a perceptual value (for the Beer-Lambert mapping).
pub(crate) fn perceptual_to_linear(p: f32) -> f32 {
    srgb_to_linear(p.clamp(0.0, 1.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 64x32: left half dark (top quarter-rows 10000, bottom 0), right half white.
    fn blocks() -> LumaImage {
        let mut data = Vec::with_capacity(64 * 32);
        for y in 0..32 {
            for x in 0..64 {
                data.push(match (x < 32, y < 16) {
                    (false, _) => 65535,
                    (true, true) => 10000,
                    (true, false) => 0,
                });
            }
        }
        LumaImage::new(64, 32, data).unwrap()
    }

    const GW: usize = 9;
    const GH: usize = 5;

    #[test]
    fn orientation_bottom_row_first() {
        let g = sample_grid(&blocks(), &ImageAdjust::default(), GW, GH);
        assert!(g[0] < 0.01, "bottom-left is black: {}", g[0]);
        let top_left = g[(GH - 1) * GW];
        assert!((top_left - 10000.0 / 65535.0).abs() < 0.01, "{top_left}");
        assert!(g[GW - 1] > 0.99 && g[GH * GW - 1] > 0.99);
    }

    #[test]
    fn mirror_flips_columns() {
        let adj = ImageAdjust {
            mirror: true,
            ..Default::default()
        };
        let g = sample_grid(&blocks(), &adj, GW, GH);
        assert!(g[0] > 0.99 && g[GW - 1] < 0.01);
    }

    #[test]
    fn quarter_turn_swaps_axes() {
        // After a clockwise quarter turn the white right half ends up at the bottom
        // and the dark left half on top.
        let adj = ImageAdjust {
            rotate_quarter: 1,
            ..Default::default()
        };
        assert_eq!(adj.canvas_size(64, 32), (32, 64));
        let g = sample_grid(&blocks(), &adj, GH, GW);
        let (w, h) = (GH, GW);
        assert!(g[..w].iter().all(|&v| v > 0.99), "bottom row white: {g:?}");
        assert!(
            g[(h - 1) * w..].iter().all(|&v| v < 0.2),
            "top row dark: {g:?}"
        );
        // The black (bottom-left) block rotates to the top-left corner.
        assert!(g[(h - 1) * w] < 0.01);
    }

    #[test]
    fn crop_selects_region() {
        let adj = ImageAdjust {
            crop: CropRect {
                x: 0.5,
                y: 0.0,
                w: 0.5,
                h: 1.0,
            },
            ..Default::default()
        };
        let g = sample_grid(&blocks(), &adj, GW, GH);
        // Column 0 sits exactly on the crop edge and may blend with its neighbour.
        let inner = g.iter().enumerate().filter(|(k, _)| k % GW != 0);
        assert!(inner.into_iter().all(|(_, &v)| v > 0.99), "{g:?}");
        assert!((adj.crop_aspect(64, 32) - 1.0).abs() < 1e-9);
    }

    #[test]
    fn free_rotation_leaves_white_corners() {
        let black = LumaImage::new(32, 32, vec![0; 32 * 32]).unwrap();
        let adj = ImageAdjust {
            rotate_deg: 45.0,
            ..Default::default()
        };
        let g = sample_grid(&black, &adj, 9, 9);
        assert!(g[0] > 0.99, "corner uncovered by the rotated image");
        assert!(g[4 * 9 + 4] < 0.01, "centre stays black");
    }

    #[test]
    fn tone_controls() {
        let mut v = vec![0.0, srgb_to_linear(0.5), 1.0];
        tone_grid(&mut v, &ImageAdjust::default());
        assert!((v[1] - 0.5).abs() < 1e-4);

        let mut v = vec![0.0, 1.0];
        tone_grid(
            &mut v,
            &ImageAdjust {
                invert: true,
                ..Default::default()
            },
        );
        assert!((v[0] - 1.0).abs() < 1e-6 && v[1].abs() < 1e-6, "{v:?}");

        let mut v = vec![srgb_to_linear(0.5)];
        tone_grid(
            &mut v,
            &ImageAdjust {
                gamma: 2.0,
                ..Default::default()
            },
        );
        assert!((v[0] - 0.25).abs() < 1e-3);

        // A curve that lifts mid-tones.
        let mut v = vec![srgb_to_linear(0.5), 0.0, 1.0];
        tone_grid(
            &mut v,
            &ImageAdjust {
                curve: vec![[0.0, 0.0], [0.5, 0.7], [1.0, 1.0]],
                ..Default::default()
            },
        );
        assert!((v[0] - 0.7).abs() < 1e-3 && v[1].abs() < 1e-6 && (v[2] - 1.0).abs() < 1e-6);
    }
}
