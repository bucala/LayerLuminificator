use ll_image::LumaImage;

/// Synthetic picture used before the user imports one and in golden tests:
/// a soft radial sun over a vertical gradient, with rings and a checker band
/// that exercise both smooth tones and sharp detail.
pub fn demo_image(width: usize, height: usize) -> LumaImage {
    let mut data = Vec::with_capacity(width * height);
    let aspect = height as f64 / width as f64;
    for y in 0..height {
        let ny = y as f64 / (height - 1).max(1) as f64;
        for x in 0..width {
            let nx = x as f64 / (width - 1).max(1) as f64;
            let (dx, dy) = (nx - 0.5, (ny - 0.42) * aspect);
            let r = (dx * dx + dy * dy).sqrt();
            let sky = 0.15 + 0.6 * (1.0 - ny);
            let sun = (-(r * r) / 0.012).exp();
            let rings = if r > 0.16 && r < 0.36 {
                0.5 + 0.5 * (r * std::f64::consts::TAU * 14.0).cos()
            } else {
                0.0
            };
            let checker = if ny > 0.82 {
                if ((nx * 24.0) as i32 + (ny * 24.0) as i32) % 2 == 0 {
                    0.05
                } else {
                    0.95
                }
            } else {
                -1.0
            };
            let v = if checker >= 0.0 {
                checker
            } else {
                (sky * (1.0 - 0.35 * rings) + 0.85 * sun).min(1.0)
            };
            // Stored as linear light, like decoded photos.
            data.push((ll_image::srgb_to_linear(v as f32) * 65535.0).round() as u16);
        }
    }
    LumaImage::new(width, height, data).expect("non-empty demo image")
}
