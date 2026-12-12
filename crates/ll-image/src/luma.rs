use crate::color::srgb_to_linear;

/// Single-channel image of linear-light luminance, `Y · 65535`.
#[derive(Clone, Debug, PartialEq)]
pub struct LumaImage {
    pub width: usize,
    pub height: usize,
    /// Row-major, row 0 is the top of the picture.
    pub data: Vec<u16>,
}

impl LumaImage {
    pub fn new(width: usize, height: usize, data: Vec<u16>) -> Option<Self> {
        (width > 0 && height > 0 && data.len() == width * height).then_some(Self {
            width,
            height,
            data,
        })
    }

    #[inline]
    fn at(&self, x: usize, y: usize) -> f32 {
        self.data[y * self.width + x] as f32
    }

    /// Box-filtered half-resolution copy (odd edges average what exists).
    fn halve(&self) -> LumaImage {
        let w = self.width.div_ceil(2);
        let h = self.height.div_ceil(2);
        let mut data = Vec::with_capacity(w * h);
        for y in 0..h {
            let (y0, y1) = (2 * y, (2 * y + 1).min(self.height - 1));
            for x in 0..w {
                let (x0, x1) = (2 * x, (2 * x + 1).min(self.width - 1));
                let s = self.at(x0, y0) + self.at(x1, y0) + self.at(x0, y1) + self.at(x1, y1);
                data.push((s * 0.25).round() as u16);
            }
        }
        LumaImage {
            width: w,
            height: h,
            data,
        }
    }

    /// Bilinear sample at continuous pixel coordinates (pixel centres at `k + 0.5`).
    /// Coordinates are clamped to the image.
    fn bilinear(&self, x: f64, y: f64) -> f32 {
        let fx = (x - 0.5).clamp(0.0, (self.width - 1) as f64);
        let fy = (y - 0.5).clamp(0.0, (self.height - 1) as f64);
        let (x0, y0) = (fx.floor() as usize, fy.floor() as usize);
        let (x1, y1) = ((x0 + 1).min(self.width - 1), (y0 + 1).min(self.height - 1));
        let (tx, ty) = ((fx - x0 as f64) as f32, (fy - y0 as f64) as f32);
        let top = self.at(x0, y0) * (1.0 - tx) + self.at(x1, y0) * tx;
        let bottom = self.at(x0, y1) * (1.0 - tx) + self.at(x1, y1) * tx;
        top * (1.0 - ty) + bottom * ty
    }

    /// Area-weighted downscale so the longer side is at most `max_side`.
    pub fn downscale_to(&self, max_side: usize) -> LumaImage {
        let long = self.width.max(self.height);
        if long <= max_side || max_side == 0 {
            return self.clone();
        }
        let scale = max_side as f64 / long as f64;
        let w = ((self.width as f64 * scale).round() as usize).max(1);
        let h = ((self.height as f64 * scale).round() as usize).max(1);
        let pyramid = Pyramid::new(self.clone());
        let footprint = self.width as f64 / w as f64;
        let mut data = Vec::with_capacity(w * h);
        for y in 0..h {
            for x in 0..w {
                let sx = (x as f64 + 0.5) * self.width as f64 / w as f64;
                let sy = (y as f64 + 0.5) * self.height as f64 / h as f64;
                data.push(pyramid.sample(sx, sy, footprint).round() as u16);
            }
        }
        LumaImage {
            width: w,
            height: h,
            data,
        }
    }
}

/// Converts RGBA8 sRGB pixels to linear luminance (Rec. 709 weights).
/// Transparent pixels are composited over white, which maps to the thinnest relief.
pub fn luminance_from_rgba(rgba: &[u8], width: usize, height: usize) -> Option<LumaImage> {
    if width == 0 || height == 0 || rgba.len() != width * height * 4 {
        return None;
    }
    let lut: Vec<f32> = (0..256).map(|i| srgb_to_linear(i as f32 / 255.0)).collect();
    let data = rgba
        .as_chunks::<4>()
        .0
        .iter()
        .map(|p| {
            let y = 0.2126 * lut[p[0] as usize]
                + 0.7152 * lut[p[1] as usize]
                + 0.0722 * lut[p[2] as usize];
            let a = p[3] as f32 / 255.0;
            let y = a * y + (1.0 - a);
            (y.clamp(0.0, 1.0) * 65535.0).round() as u16
        })
        .collect();
    LumaImage::new(width, height, data)
}

/// Mip pyramid for trilinear, area-correct sampling at any footprint.
pub(crate) struct Pyramid {
    levels: Vec<LumaImage>,
}

impl Pyramid {
    pub(crate) fn new(base: LumaImage) -> Self {
        let mut levels = vec![base];
        while {
            let last = levels.last().unwrap();
            last.width > 1 || last.height > 1
        } {
            let next = levels.last().unwrap().halve();
            levels.push(next);
        }
        Self { levels }
    }

    pub(crate) fn width(&self) -> usize {
        self.levels[0].width
    }

    pub(crate) fn height(&self) -> usize {
        self.levels[0].height
    }

    /// Samples at base-level pixel coordinates with a square footprint of
    /// `footprint` base pixels. Returns `Y · 65535`.
    pub(crate) fn sample(&self, x: f64, y: f64, footprint: f64) -> f32 {
        let lod = footprint
            .max(1.0)
            .log2()
            .min((self.levels.len() - 1) as f64);
        let l0 = lod.floor() as usize;
        let t = (lod - l0 as f64) as f32;
        let at = |level: usize| {
            let img = &self.levels[level];
            let sx = x * img.width as f64 / self.levels[0].width as f64;
            let sy = y * img.height as f64 / self.levels[0].height as f64;
            img.bilinear(sx, sy)
        };
        let a = at(l0);
        if t <= 0.0 || l0 + 1 >= self.levels.len() {
            a
        } else {
            a * (1.0 - t) + at(l0 + 1) * t
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rgba_luminance_and_alpha() {
        let px = [
            0, 0, 0, 255, // black
            255, 255, 255, 255, // white
            0, 0, 0, 0, // transparent → white
            255, 0, 0, 255, // red
        ];
        let img = luminance_from_rgba(&px, 2, 2).unwrap();
        assert_eq!(img.data[0], 0);
        assert_eq!(img.data[1], 65535);
        assert_eq!(img.data[2], 65535);
        assert!((img.data[3] as f32 / 65535.0 - 0.2126).abs() < 1e-3);
        assert!(luminance_from_rgba(&px, 3, 2).is_none());
    }

    #[test]
    fn downscale_preserves_mean() {
        let data: Vec<u16> = (0..64 * 48)
            .map(|i| if (i / 64 + i % 64) % 2 == 0 { 0 } else { 60000 })
            .collect();
        let img = LumaImage::new(64, 48, data).unwrap();
        let small = img.downscale_to(16);
        assert_eq!((small.width, small.height), (16, 12));
        for &v in &small.data {
            assert!((v as f32 - 30000.0).abs() < 600.0, "{v}");
        }
    }
}
