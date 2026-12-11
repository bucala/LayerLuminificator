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

#[cfg(test)]
mod tests {
    use super::*;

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
