/// Separable Gaussian blur in place. `sigma` is in grid nodes; edges clamp.
pub fn gaussian_blur(data: &mut [f32], width: usize, height: usize, sigma: f64) {
    if sigma < 0.3 || width == 0 || height == 0 {
        return;
    }
    assert_eq!(data.len(), width * height);
    let radius = (3.0 * sigma).ceil() as isize;
    let kernel: Vec<f32> = {
        let raw: Vec<f64> = (-radius..=radius)
            .map(|k| (-(k * k) as f64 / (2.0 * sigma * sigma)).exp())
            .collect();
        let sum: f64 = raw.iter().sum();
        raw.iter().map(|w| (w / sum) as f32).collect()
    };

    let mut line = vec![0f32; width.max(height)];
    let clamp = |k: isize, n: usize| k.clamp(0, n as isize - 1) as usize;

    for row in data.chunks_exact_mut(width) {
        line[..width].copy_from_slice(row);
        for (i, out) in row.iter_mut().enumerate() {
            *out = kernel
                .iter()
                .enumerate()
                .map(|(k, w)| w * line[clamp(i as isize + k as isize - radius, width)])
                .sum();
        }
    }
    for i in 0..width {
        for j in 0..height {
            line[j] = data[j * width + i];
        }
        for j in 0..height {
            data[j * width + i] = kernel
                .iter()
                .enumerate()
                .map(|(k, w)| w * line[clamp(j as isize + k as isize - radius, height)])
                .sum();
        }
    }
}

/// Unsharp mask in place: `v + amount · (v − blur(v))`, clamped to `[0, 1]`.
/// `sigma` is in grid nodes.
pub fn unsharp_mask(data: &mut [f32], width: usize, height: usize, sigma: f64, amount: f64) {
    if amount <= 0.0 || sigma < 0.3 {
        return;
    }
    let mut blurred = data.to_vec();
    gaussian_blur(&mut blurred, width, height, sigma);
    let a = amount as f32;
    for (v, b) in data.iter_mut().zip(&blurred) {
        *v = (*v + a * (*v - b)).clamp(0.0, 1.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unsharp_increases_edge_contrast() {
        let (w, h) = (20, 4);
        let mut d: Vec<f32> = (0..w * h)
            .map(|k| if k % w < 10 { 0.3 } else { 0.7 })
            .collect();
        unsharp_mask(&mut d, w, h, 1.5, 1.0);
        assert!(d[9] < 0.3 && d[10] > 0.7, "{:?}", &d[..w]);
        assert!((d[0] - 0.3).abs() < 1e-4, "flat regions unchanged");
    }

    #[test]
    fn preserves_constant_and_mean() {
        let mut flat = vec![0.4f32; 20 * 10];
        gaussian_blur(&mut flat, 20, 10, 2.0);
        assert!(flat.iter().all(|v| (v - 0.4).abs() < 1e-5));

        let mut spike = vec![0f32; 31 * 31];
        spike[15 * 31 + 15] = 1.0;
        gaussian_blur(&mut spike, 31, 31, 1.5);
        let sum: f32 = spike.iter().sum();
        assert!((sum - 1.0).abs() < 1e-4);
        assert!(spike[15 * 31 + 15] < 0.2);
    }
}
