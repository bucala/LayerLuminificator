use ll_image::{gaussian_blur, srgb_to_linear, tone_grid, unsharp_mask};

use crate::{ChromaError, ChromaGrid, ChromaParams, PreparedChroma, check_range, pixel_count};

pub(super) fn prepare(
    rgba: &[u8],
    width: usize,
    height: usize,
    p: &ChromaParams,
) -> Result<PreparedChroma, ChromaError> {
    if rgba.len()
        != width
            .checked_mul(height)
            .and_then(|n| n.checked_mul(4))
            .unwrap_or(0)
        || rgba.is_empty()
    {
        return Err(ChromaError("RGBA buffer does not match its dimensions"));
    }
    let a = &p.image;
    let c = a.crop;
    for (v, lo, hi) in [
        (c.x, 0.0, 1.0),
        (c.y, 0.0, 1.0),
        (c.w, f64::MIN_POSITIVE, 1.0),
        (c.h, f64::MIN_POSITIVE, 1.0),
        (a.rotate_deg, -45.0, 45.0),
        (a.brightness, -1.0, 1.0),
        (a.contrast, 0.0, 4.0),
        (a.gamma, 0.1, 5.0),
        (a.sharpen_amount, 0.0, 5.0),
        (a.sharpen_radius_mm, 0.05, 5.0),
        (a.smoothing_mm, 0.0, 3.0),
    ] {
        check_range(v, lo, hi, "image adjustments")?;
    }
    if c.x + c.w > 1.0 + 1e-9
        || c.y + c.h > 1.0 + 1e-9
        || a.rotate_quarter > 3
        || a.curve.len() > 16
        || a.curve.iter().flatten().any(|v| !(0.0..=1.0).contains(v))
    {
        return Err(ChromaError("image adjustments"));
    }
    let gw = (p.width_mm / p.pixel_mm + 1e-10).floor() as usize;
    let gh = (p.height_mm / p.pixel_mm + 1e-10).floor() as usize;
    let grid = ChromaGrid {
        width: gw,
        height: gh,
        pixel_x: p.width_mm / gw as f64,
        pixel_y: p.height_mm / gh as f64,
    };
    let (cw, ch) = a.canvas_size(width, height);
    let (cw, ch) = (cw as f64, ch as f64);
    let (sin, cos) = (-a.rotate_deg.to_radians()).sin_cos();
    let lod = ((c.w * cw / gw as f64).max(c.h * ch / gh as f64))
        .max(1.0)
        .log2();
    let mut rgb = vec![[0.; 3]; pixel_count(gw, gh)?];
    let srgb = std::array::from_fn::<_, 256, _>(|i| srgb_to_linear(i as f32 / 255.0));
    let mut coords = Vec::with_capacity(rgb.len());
    for y in 0..gh {
        let dy = (c.y + c.h * (y as f64 + 0.5) / gh as f64 - 0.5) * ch;
        for x in 0..gw {
            let nx = (x as f64 + 0.5) / gw as f64;
            let dx = (c.x + c.w * if a.mirror { 1.0 - nx } else { nx } - 0.5) * cw;
            let (rx, ry) = (
                cw * 0.5 + dx * cos - dy * sin,
                ch * 0.5 + dx * sin + dy * cos,
            );
            if !(0.0..=cw).contains(&rx) || !(0.0..=ch).contains(&ry) {
                coords.push(None);
                continue;
            }
            let (w, h) = (width as f64, height as f64);
            let (sx, sy) = match a.rotate_quarter {
                0 => (rx, ry),
                1 => (ry, h - rx),
                2 => (w - rx, h - ry),
                _ => (w - ry, rx),
            };
            coords.push(Some((sx / w, sy / h)));
        }
    }
    let sigma_scale = 1.0 / (grid.pixel_x * grid.pixel_y).sqrt();
    for channel in 0..3 {
        let linear = rgba
            .as_chunks::<4>()
            .0
            .iter()
            .map(|p| {
                let alpha = p[3] as f32 / 255.0;
                ((1.0 - alpha * (1.0 - srgb[p[channel] as usize])) * 65535.0).round() as u16
            })
            .collect();
        let mut fine = Mip {
            data: linear,
            w: width,
            h: height,
        };
        let mut remaining = lod;
        while remaining >= 1.0 && (fine.w > 1 || fine.h > 1) {
            fine = fine.halve();
            remaining -= 1.0;
        }
        let coarse = (remaining > 0.0 && (fine.w > 1 || fine.h > 1)).then(|| fine.halve());
        let mut plane: Vec<_> = coords
            .iter()
            .map(|&coord| {
                coord.map_or(1.0, |(x, y)| {
                    let f = fine.sample(x, y);
                    coarse
                        .as_ref()
                        .map_or(f, |c| f + remaining as f32 * (c.sample(x, y) - f))
                })
            })
            .collect();
        tone_grid(&mut plane, a);
        unsharp_mask(
            &mut plane,
            gw,
            gh,
            a.sharpen_radius_mm * sigma_scale,
            a.sharpen_amount,
        );
        gaussian_blur(&mut plane, gw, gh, a.smoothing_mm * sigma_scale);
        for (pixel, v) in rgb.iter_mut().zip(plane) {
            pixel[channel] = v;
        }
    }
    Ok(PreparedChroma { grid, rgb })
}

struct Mip {
    data: Vec<u16>,
    w: usize,
    h: usize,
}

impl Mip {
    fn halve(&self) -> Self {
        let (w, h) = (self.w.div_ceil(2), self.h.div_ceil(2));
        let mut data = Vec::with_capacity(w * h);
        for y in 0..h {
            let (a, b) = (2 * y * self.w, (2 * y + 1).min(self.h - 1) * self.w);
            for x in 0..w {
                let (l, r) = (2 * x, (2 * x + 1).min(self.w - 1));
                let sum = [a + l, a + r, b + l, b + r]
                    .into_iter()
                    .map(|i| self.data[i] as u32)
                    .sum::<u32>();
                data.push(((sum + 2) / 4) as u16);
            }
        }
        Self { data, w, h }
    }

    fn sample(&self, x: f64, y: f64) -> f32 {
        let x = (x * self.w as f64 - 0.5).clamp(0.0, (self.w - 1) as f64);
        let y = (y * self.h as f64 - 0.5).clamp(0.0, (self.h - 1) as f64);
        let (i, j) = (x as usize, y as usize);
        let (r, b) = ((i + 1).min(self.w - 1), (j + 1).min(self.h - 1));
        let (tx, ty) = (x.fract() as f32, y.fract() as f32);
        let at = |i, j| self.data[j * self.w + i] as f32;
        ((at(i, j) * (1.0 - tx) + at(r, j) * tx) * (1.0 - ty)
            + (at(i, b) * (1.0 - tx) + at(r, b) * tx) * ty)
            / 65535.0
    }
}
