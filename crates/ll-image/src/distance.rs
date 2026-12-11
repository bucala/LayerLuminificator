//! Euclidean distance transform (Felzenszwalb & Huttenlocher), linear time.

/// Distance (in grid nodes) from every node to the nearest node where `mask`
/// is true. Nodes inside the mask get 0. With an empty mask every node is
/// `f32::INFINITY`.
pub fn distance_to_mask(mask: &[bool], width: usize, height: usize) -> Vec<f32> {
    assert_eq!(mask.len(), width * height);
    const INF: f64 = 1e20;
    let mut grid: Vec<f64> = mask.iter().map(|&m| if m { 0.0 } else { INF }).collect();
    let n = width.max(height);
    let mut f = vec![0.0; n];
    let mut d = vec![0.0; n];
    let mut v = vec![0usize; n];
    let mut z = vec![0.0; n + 1];
    for i in 0..width {
        for j in 0..height {
            f[j] = grid[j * width + i];
        }
        edt_1d(&f[..height], &mut d[..height], &mut v, &mut z);
        for j in 0..height {
            grid[j * width + i] = d[j];
        }
    }
    for j in 0..height {
        let row = &mut grid[j * width..(j + 1) * width];
        f[..width].copy_from_slice(row);
        edt_1d(&f[..width], &mut d[..width], &mut v, &mut z);
        row.copy_from_slice(&d[..width]);
    }
    grid.iter()
        .map(|&s| {
            if s >= INF * 0.5 {
                f32::INFINITY
            } else {
                s.sqrt() as f32
            }
        })
        .collect()
}

/// Squared distance transform of a sampled function (lower envelope of parabolas).
fn edt_1d(f: &[f64], d: &mut [f64], v: &mut [usize], z: &mut [f64]) {
    let n = f.len();
    if n == 0 {
        return;
    }
    let mut k = 0usize;
    v[0] = 0;
    z[0] = f64::NEG_INFINITY;
    z[1] = f64::INFINITY;
    for q in 1..n {
        loop {
            let p = v[k];
            let s = ((f[q] + (q * q) as f64) - (f[p] + (p * p) as f64)) / (2.0 * (q - p) as f64);
            if s <= z[k] && k > 0 {
                k -= 1;
                continue;
            }
            if s <= z[k] {
                // k == 0: replace the only parabola.
                v[0] = q;
                z[1] = f64::INFINITY;
                break;
            }
            k += 1;
            v[k] = q;
            z[k] = s;
            z[k + 1] = f64::INFINITY;
            break;
        }
    }
    k = 0;
    for (q, out) in d.iter_mut().enumerate() {
        while z[k + 1] < q as f64 {
            k += 1;
        }
        let p = v[k];
        let dq = q as f64 - p as f64;
        *out = dq * dq + f[p];
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn brute(mask: &[bool], w: usize, h: usize) -> Vec<f32> {
        (0..w * h)
            .map(|k| {
                let (x, y) = ((k % w) as f64, (k / w) as f64);
                mask.iter()
                    .enumerate()
                    .filter(|(_, m)| **m)
                    .map(|(m, _)| ((m % w) as f64 - x).hypot((m / w) as f64 - y))
                    .fold(f64::INFINITY, f64::min) as f32
            })
            .collect()
    }

    #[test]
    fn single_point() {
        let mut m = vec![false; 25];
        m[12] = true;
        let d = distance_to_mask(&m, 5, 5);
        assert_eq!(d[12], 0.0);
        assert!((d[0] - 8f32.sqrt()).abs() < 1e-6);
        assert!(distance_to_mask(&[false; 4], 2, 2)[0].is_infinite());
    }

    proptest! {
        #[test]
        fn matches_brute_force(w in 1usize..14, h in 1usize..14, bits in proptest::collection::vec(proptest::bool::weighted(0.15), 196)) {
            let mask: Vec<bool> = bits[..w * h].to_vec();
            if mask.iter().any(|&b| b) {
                let a = distance_to_mask(&mask, w, h);
                let b = brute(&mask, w, h);
                for (x, y) in a.iter().zip(&b) {
                    prop_assert!((x - y).abs() < 1e-4, "{} vs {}", x, y);
                }
            }
        }
    }
}
