use ll_core::Mesh;

use crate::sheet::{MAX_TRIANGLES, SheetError};
use crate::surface::CHORD_TOLERANCE_MM;

/// Surface of revolution (cylinder or frustum) standing on the bed, axis = Z.
///
/// `u ∈ [0, 1)` is the fraction of a turn, `v` the slant distance (mm) from the
/// bottom edge along the back surface, `t` the wall thickness at that point.
/// The back surface is the outer skin when `relief_inside` (smooth outside),
/// otherwise the inner skin.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TubeSurface {
    /// Back-surface radius at the bottom edge (mm).
    pub r_bottom: f64,
    /// Back-surface radius at the top edge (mm).
    pub r_top: f64,
    /// Vertical height (mm).
    pub height: f64,
    pub relief_inside: bool,
}

impl TubeSurface {
    pub fn slant_length(&self) -> f64 {
        self.height.hypot(self.r_top - self.r_bottom)
    }

    fn slope(&self) -> (f64, f64) {
        let l = self.slant_length();
        ((self.r_top - self.r_bottom) / l, self.height / l)
    }

    /// Smallest radius reached by any point for relief offsets up to `t_max`.
    pub fn min_radius(&self, t_max: f64) -> f64 {
        let (_, cos) = self.slope();
        let r = self.r_bottom.min(self.r_top);
        if self.relief_inside {
            r - t_max / cos
        } else {
            r
        }
    }

    pub fn map(&self, u: f64, v: f64, t: f64) -> [f64; 3] {
        let (sin, cos) = self.slope();
        let r_back = self.r_bottom + v * sin;
        let z = v * cos;
        // Inside relief walks the turn clockwise so the map stays orientation preserving.
        let (t, theta) = if self.relief_inside {
            (-t, -std::f64::consts::TAU * u)
        } else {
            (t, std::f64::consts::TAU * u)
        };
        // Horizontal offset keeps both rims flat on the bed; dividing by cos
        // keeps the wall thickness measured along the normal equal to `t`.
        let r = r_back + t / cos;
        let (s, c) = theta.sin_cos();
        [r * c, r * s, z]
    }
}

pub struct TubeInput<'a> {
    /// Nodes around the circumference (periodic: node `columns` is node 0).
    pub columns: usize,
    /// Nodes along the slant.
    pub rows: usize,
    /// Row spacing along the slant (mm).
    pub pitch: f64,
    /// Relief offset per node, row-major `j * columns + i`, row 0 at the bottom.
    pub top: &'a [f32],
    /// Target spacing of the coarse back interior (mm).
    pub back_cell_mm: f64,
}

/// Builds a closed tube (genus 1): full-resolution relief, coarse back, and
/// two end walls.
pub fn build_tube(input: &TubeInput, surface: &TubeSurface) -> Result<Mesh, SheetError> {
    let (w, h, pitch) = (input.columns, input.rows, input.pitch);
    if w < 3 || h < 2 {
        return Err(SheetError::TooSmall {
            width: w,
            height: h,
        });
    }
    if !(pitch.is_finite() && pitch > 0.0) {
        return Err(SheetError::InvalidPitch);
    }
    let requested = 2 * w * (h - 1) + 8 * w;
    if requested > MAX_TRIANGLES {
        return Err(SheetError::TooManyTriangles {
            requested,
            limit: MAX_TRIANGLES,
        });
    }
    if input.top.len() != w * h {
        return Err(SheetError::LengthMismatch {
            what: "top",
            expected: w * h,
            actual: input.top.len(),
        });
    }
    if let Some(k) = input.top.iter().position(|t| !(t.is_finite() && *t > 0.0)) {
        return Err(SheetError::NonPositiveThickness {
            i: k % w,
            j: k / w,
            value: input.top[k],
        });
    }

    let node = |i: usize, j: usize| j * w + (i % w);
    let u_of = |i: usize| i as f64 / w as f64;
    let top = input.top;
    let mut mesh = Mesh::with_capacity(w * h + 4 * w, requested);

    for j in 0..h {
        let v = j as f64 * pitch;
        for i in 0..w {
            let t = top[node(i, j)];
            mesh.push_vertex(to_f32(surface.map(u_of(i), v, t as f64)), t);
        }
    }
    for j in 0..h - 1 {
        for i in 0..w {
            let (a, b, c, d) = (
                node(i, j),
                node(i + 1, j),
                node(i + 1, j + 1),
                node(i, j + 1),
            );
            let diag_ac = (top[a] - top[c]).abs();
            let diag_bd = (top[b] - top[d]).abs();
            let [a, b, c, d] = [a, b, c, d].map(|k| k as u32);
            if diag_ac <= diag_bd {
                mesh.push_triangle(a, b, c);
                mesh.push_triangle(a, c, d);
            } else {
                mesh.push_triangle(a, b, d);
                mesh.push_triangle(b, c, d);
            }
        }
    }

    // Back: full-resolution end rows (shared with the walls), coarse rows and
    // columns in between, joined by strips that merge two loops by angle.
    let circumference_min = std::f64::consts::TAU * surface.r_bottom.min(surface.r_top);
    let chord = (8.0 * surface.r_bottom.min(surface.r_top) * CHORD_TOLERANCE_MM).sqrt();
    let col_mm = circumference_min / w as f64;
    let ku = ((input.back_cell_mm.min(chord) / col_mm).floor() as usize).clamp(1, w / 3);
    let kv = ((input.back_cell_mm / pitch).floor() as usize).max(1);
    let mut rows: Vec<usize> = (0..h).step_by(kv).collect();
    if *rows.last().unwrap() != h - 1 {
        rows.push(h - 1);
    }
    let coarse_cols: Vec<usize> = (0..w).step_by(ku).collect();
    let mut back_rows: Vec<(Vec<u32>, Vec<f64>)> = Vec::with_capacity(rows.len());
    for (r, &j) in rows.iter().enumerate() {
        let full = r == 0 || r == rows.len() - 1;
        let cols: Vec<usize> = if full {
            (0..w).collect()
        } else {
            coarse_cols.clone()
        };
        let v = j as f64 * pitch;
        let ids = cols
            .iter()
            .map(|&i| mesh.push_vertex(to_f32(surface.map(u_of(i), v, 0.0)), top[node(i, j)]))
            .collect();
        back_rows.push((ids, cols.iter().map(|&i| u_of(i)).collect()));
    }
    for pair in back_rows.windows(2) {
        back_strip(&mut mesh, &pair[0], &pair[1]);
    }

    // End walls. Bottom edge walks +u with the solid on its left (as the flat
    // sheet's ring does); the top edge walks −u.
    let (bottom_back, top_back) = (&back_rows[0].0, &back_rows[back_rows.len() - 1].0);
    for i in 0..w {
        let q = (i + 1) % w;
        let (tp, tq) = (node(i, 0) as u32, node(q, 0) as u32);
        let (bp, bq) = (bottom_back[i], bottom_back[q]);
        mesh.push_triangle(tp, bp, bq);
        mesh.push_triangle(tp, bq, tq);
        let (tp, tq) = (node(q, h - 1) as u32, node(i, h - 1) as u32);
        let (bp, bq) = (top_back[q], top_back[i]);
        mesh.push_triangle(tp, bp, bq);
        mesh.push_triangle(tp, bq, tq);
    }
    Ok(mesh)
}

/// Triangulates the band between two closed loops (lower row, upper row), each
/// starting at u = 0 with increasing u. Wound to face −t (the back side).
fn back_strip(mesh: &mut Mesh, lower: &(Vec<u32>, Vec<f64>), upper: &(Vec<u32>, Vec<f64>)) {
    let (lo, lu) = lower;
    let (up, uu) = upper;
    let (nl, nu) = (lo.len(), up.len());
    let next_u = |us: &[f64], k: usize| if k + 1 < us.len() { us[k + 1] } else { 1.0 };
    let (mut a, mut b) = (0, 0);
    while a < nl || b < nu {
        if a < nl && (b == nu || next_u(lu, a) <= next_u(uu, b)) {
            mesh.push_triangle(lo[a], up[b % nu], lo[(a + 1) % nl]);
            a += 1;
        } else {
            mesh.push_triangle(lo[a % nl], up[b], up[(b + 1) % nu]);
            b += 1;
        }
    }
}

#[inline]
fn to_f32(p: [f64; 3]) -> [f32; 3] {
    [p[0] as f32, p[1] as f32, p[2] as f32]
}

#[cfg(test)]
mod tests {
    use super::*;
    use ll_core::validate;
    use proptest::prelude::*;

    fn det(s: &TubeSurface, u: f64, v: f64, t: f64) -> f64 {
        let (hu, h) = (1e-6, 1e-4);
        let p = s.map(u, v, t);
        let d = |q: [f64; 3], e: f64| [(q[0] - p[0]) / e, (q[1] - p[1]) / e, (q[2] - p[2]) / e];
        let (a, b, c) = (
            d(s.map(u + hu, v, t), hu),
            d(s.map(u, v + h, t), h),
            d(s.map(u, v, t + h), h),
        );
        a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0])
            + a[2] * (b[0] * c[1] - b[1] * c[0])
    }

    fn surfaces() -> Vec<TubeSurface> {
        let mut out = Vec::new();
        for relief_inside in [true, false] {
            for (rb, rt) in [(30.0, 30.0), (40.0, 25.0), (25.0, 40.0)] {
                out.push(TubeSurface {
                    r_bottom: rb,
                    r_top: rt,
                    height: 50.0,
                    relief_inside,
                });
            }
        }
        out
    }

    #[test]
    fn orientation_preserving() {
        for s in surfaces() {
            for u in [0.0, 0.3, 0.8] {
                assert!(det(&s, u, 10.0, 1.5) > 0.0, "{s:?}");
            }
        }
    }

    #[test]
    fn cylinder_volume_and_genus() {
        let s = TubeSurface {
            r_bottom: 30.0,
            r_top: 30.0,
            height: 40.0,
            relief_inside: true,
        };
        let (w, pitch) = (400, 0.5);
        let h = (40.0f64 / pitch) as usize + 1;
        let top = vec![2.0f32; w * h];
        let m = build_tube(
            &TubeInput {
                columns: w,
                rows: h,
                pitch,
                top: &top,
                back_cell_mm: 5.0,
            },
            &s,
        )
        .unwrap();
        let r = validate(&m);
        assert!(r.is_watertight, "{r:?}");
        assert_eq!(r.genus, Some(1));
        let expected = std::f64::consts::PI * (30.0f64.powi(2) - 28.0f64.powi(2)) * 40.0;
        assert!(
            (r.signed_volume - expected).abs() / expected < 5e-3,
            "{} vs {expected}",
            r.signed_volume
        );
        let (min, max) = m.bounds().unwrap();
        assert!(
            (max.x - min.x - 60.0).abs() < 0.01,
            "outer diameter is the back surface"
        );
        assert!(min.z.abs() < 1e-6 && (max.z - 40.0).abs() < 1e-3);
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(32))]
        #[test]
        fn random_tubes_are_watertight(
            w in 12usize..120,
            h in 3usize..40,
            seed in any::<u64>(),
            s in 0usize..6,
            cell in 0.5f64..8.0,
        ) {
            let surface = surfaces()[s];
            let pitch = surface.slant_length() / (h - 1) as f64;
            let mut state = seed | 1;
            let top: Vec<f32> = (0..w * h).map(|_| {
                state ^= state << 13; state ^= state >> 7; state ^= state << 17;
                0.6 + (state % 1000) as f32 / 1000.0 * 2.4
            }).collect();
            let m = build_tube(&TubeInput { columns: w, rows: h, pitch, top: &top, back_cell_mm: cell }, &surface).unwrap();
            let r = validate(&m);
            prop_assert!(r.is_watertight, "{:?}", r);
            prop_assert_eq!(r.genus, Some(1));
            prop_assert!(r.signed_volume > 0.0);
        }
    }
}
