//! Monotone tone curve (Fritsch-Carlson cubic Hermite through control points).

/// Evaluates a curve through `points` (x, y in `[0, 1]`) at `n + 1` evenly spaced
/// inputs. Points are sorted by x, clamped, and duplicate x values dropped; the
/// curve is extended flat beyond the first and last point. Monotone input data
/// gives a monotone curve without overshoot.
pub fn curve_lut(points: &[[f64; 2]], n: usize) -> Vec<f32> {
    let mut pts: Vec<[f64; 2]> = points
        .iter()
        .filter(|p| p[0].is_finite() && p[1].is_finite())
        .map(|p| [p[0].clamp(0.0, 1.0), p[1].clamp(0.0, 1.0)])
        .collect();
    pts.sort_by(|a, b| a[0].total_cmp(&b[0]));
    pts.dedup_by(|b, a| (b[0] - a[0]).abs() < 1e-6);
    let at = |k: usize| k as f64 / n as f64;
    match pts.len() {
        0 => return (0..=n).map(|k| at(k) as f32).collect(),
        1 => return vec![pts[0][1] as f32; n + 1],
        _ => {}
    }
    let m = pts.len();
    let delta: Vec<f64> = (0..m - 1)
        .map(|k| (pts[k + 1][1] - pts[k][1]) / (pts[k + 1][0] - pts[k][0]))
        .collect();
    let mut tangent = vec![0.0; m];
    tangent[0] = delta[0];
    tangent[m - 1] = delta[m - 2];
    for k in 1..m - 1 {
        tangent[k] = if delta[k - 1] * delta[k] <= 0.0 {
            0.0
        } else {
            (delta[k - 1] + delta[k]) * 0.5
        };
    }
    for k in 0..m - 1 {
        if delta[k] == 0.0 {
            tangent[k] = 0.0;
            tangent[k + 1] = 0.0;
            continue;
        }
        let (a, b) = (tangent[k] / delta[k], tangent[k + 1] / delta[k]);
        let s = a * a + b * b;
        if s > 9.0 {
            let t = 3.0 / s.sqrt();
            tangent[k] = t * a * delta[k];
            tangent[k + 1] = t * b * delta[k];
        }
    }
    let mut seg = 0;
    (0..=n)
        .map(|k| {
            let x = at(k);
            if x <= pts[0][0] {
                return pts[0][1] as f32;
            }
            if x >= pts[m - 1][0] {
                return pts[m - 1][1] as f32;
            }
            while x > pts[seg + 1][0] {
                seg += 1;
            }
            let (x0, x1) = (pts[seg][0], pts[seg + 1][0]);
            let h = x1 - x0;
            let t = (x - x0) / h;
            let (t2, t3) = (t * t, t * t * t);
            let y = (2.0 * t3 - 3.0 * t2 + 1.0) * pts[seg][1]
                + (t3 - 2.0 * t2 + t) * h * tangent[seg]
                + (-2.0 * t3 + 3.0 * t2) * pts[seg + 1][1]
                + (t3 - t2) * h * tangent[seg + 1];
            y.clamp(0.0, 1.0) as f32
        })
        .collect()
}

/// True when the curve is the identity (no points, or only points on y = x).
pub fn is_identity(points: &[[f64; 2]]) -> bool {
    let on_diagonal = points.iter().all(|p| (p[0] - p[1]).abs() < 1e-9);
    let spans = |x: f64| points.iter().any(|p| (p[0] - x).abs() < 1e-9);
    points.is_empty() || (on_diagonal && spans(0.0) && spans(1.0))
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    #[test]
    fn identity_and_endpoints() {
        let lut = curve_lut(&[[0.0, 0.0], [1.0, 1.0]], 100);
        for (k, v) in lut.iter().enumerate() {
            assert!((v - k as f32 / 100.0).abs() < 1e-6);
        }
        assert!(is_identity(&[]));
        assert!(is_identity(&[[0.0, 0.0], [1.0, 1.0]]));
        assert!(is_identity(&[[0.0, 0.0], [0.5, 0.5], [1.0, 1.0]]));
        assert!(!is_identity(&[[0.2, 0.2], [1.0, 1.0]]));
        assert!(!is_identity(&[[0.0, 0.1], [1.0, 1.0]]));
    }

    #[test]
    fn passes_through_points() {
        let pts = [[0.0, 0.0], [0.25, 0.4], [0.75, 0.6], [1.0, 1.0]];
        let lut = curve_lut(&pts, 400);
        assert!((lut[100] - 0.4).abs() < 1e-5);
        assert!((lut[300] - 0.6).abs() < 1e-5);
    }

    #[test]
    fn flat_outside_points() {
        let lut = curve_lut(&[[0.2, 0.3], [0.8, 0.9]], 10);
        assert_eq!(lut[0], 0.3);
        assert_eq!(lut[10], 0.9);
    }

    proptest! {
        #[test]
        fn monotone_input_gives_monotone_curve(ys in proptest::collection::vec(0f64..1.0, 2..7)) {
            let mut ys = ys;
            ys.sort_by(f64::total_cmp);
            let n = ys.len();
            let pts: Vec<[f64; 2]> = ys.iter().enumerate().map(|(k, &y)| [k as f64 / (n - 1) as f64, y]).collect();
            let lut = curve_lut(&pts, 512);
            for w in lut.windows(2) {
                prop_assert!(w[1] >= w[0] - 1e-6);
            }
        }
    }
}
