use std::f64::consts::{FRAC_PI_2, PI, TAU};

use ll_core::Mesh;

use crate::sheet::{MAX_TRIANGLES, SheetError};
use crate::surface::CHORD_TOLERANCE_MM;

/// Narrowest flat rim or flange the builder accepts (mm).
const MIN_RIM_MM: f64 = 0.5;

/// Thick spherical shell standing opening-down on a flat bottom (moon lamp).
///
/// The sphere is centred on the origin, Z up. Positions on the relief side
/// are addressed by `u ∈ [0, 1)`, the fraction of a turn (the seam `u = 0`
/// lies on +Y, `u = 0.5` faces −Y, increasing `u` runs counter-clockwise seen
/// from above, i.e. left to right seen from outside), and `s`, the arc length
/// (mm) on the back sphere from the top pole. The relief side ends where the
/// polar angle from the bottom pole equals `opening`; there both skins are cut
/// by a horizontal plane, which becomes the flat bottom. With a collar hole a
/// horizontal flange of `frame` thickness reaches inward from the rim to the
/// hole, its underside flush with the bottom.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SphereSurface {
    /// Back-surface radius (mm): the outer skin when `relief_inside`,
    /// otherwise the inner skin.
    pub radius: f64,
    /// Polar angle (radians) from the bottom pole to the relief side's rim.
    pub opening: f64,
    pub relief_inside: bool,
    /// Thickness of the top cap, the rim band and the flange (mm).
    pub frame: f64,
    /// Collar hole radius; `None` leaves a plain flat rim.
    pub hole_radius: Option<f64>,
}

/// Height and radius of the last ring of each skin, where it meets the flat
/// bottom (outer skin) or the bottom / flange top (inner skin).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SphereRim {
    pub outer_z: f64,
    pub outer_radius: f64,
    pub inner_z: f64,
    pub inner_radius: f64,
}

impl SphereSurface {
    /// Radii of the outer and inner skins where the thickness is `frame`.
    pub fn skin_radii(&self) -> (f64, f64) {
        if self.relief_inside {
            (self.radius, self.radius - self.frame)
        } else {
            (self.radius + self.frame, self.radius)
        }
    }

    /// Arc length on the back sphere from the top pole to the relief rim.
    pub fn arc_length(&self) -> f64 {
        self.radius * (PI - self.opening)
    }

    fn flange_thickness(&self) -> f64 {
        if self.hole_radius.is_some() {
            self.frame
        } else {
            0.0
        }
    }

    /// Rim geometry. `inner_radius` is 0 when the inner skin never reaches
    /// its end plane (opening too small for the wall).
    pub fn rim(&self) -> SphereRim {
        let (ro, ri) = self.skin_radii();
        let relief_r = if self.relief_inside { ri } else { ro };
        let z_end = -relief_r * self.opening.cos();
        let h = self.flange_thickness();
        let (zo, zi) = if self.relief_inside {
            (z_end - h, z_end)
        } else {
            (z_end, z_end + h)
        };
        let rho = |r: f64, z: f64| (r * r - z * z).max(0.0).sqrt();
        SphereRim {
            outer_z: zo,
            outer_radius: rho(ro, zo),
            inner_z: zi,
            inner_radius: rho(ri, zi),
        }
    }

    /// Overall height of the part (top pole to flat bottom).
    pub fn height(&self) -> f64 {
        self.skin_radii().0 - self.rim().outer_z
    }

    fn check(&self) -> Result<SphereRim, SheetError> {
        let bad = |m: &str| Err(SheetError::Sphere(m.to_owned()));
        if !(self.radius.is_finite() && self.radius > 0.0) {
            return bad("sphere radius must be positive");
        }
        if !(self.opening.is_finite() && self.opening > 0.0 && self.opening < PI) {
            return bad("sphere opening must be between 0 and 180 degrees");
        }
        if !(self.frame.is_finite() && self.frame > 0.0 && self.frame < self.radius * 0.5) {
            return bad("sphere frame thickness must be positive and below half the radius");
        }
        let rim = self.rim();
        let narrowest_inner = (self.skin_radii().1 - rim.inner_z.abs()).max(0.0);
        if rim.inner_radius < MIN_RIM_MM || narrowest_inner <= 0.0 {
            return bad("the sphere opening is too small for its wall thickness");
        }
        match self.hole_radius {
            Some(rh) => {
                if !(rh.is_finite() && rh >= MIN_RIM_MM) {
                    return bad("collar hole radius must be positive");
                }
                if rh > rim.inner_radius - MIN_RIM_MM {
                    return bad("the collar hole is wider than the sphere opening");
                }
            }
            None => {
                if rim.outer_radius - rim.inner_radius < MIN_RIM_MM {
                    return bad("the sphere rim is too narrow to stand on");
                }
            }
        }
        Ok(rim)
    }
}

pub struct SphereInput<'a> {
    /// Relief node spacing (mm), along the arc and around each ring.
    pub pitch: f64,
    /// Arc length from the top pole kept at `frame` thickness (solid cap).
    pub cap_mm: f64,
    /// Arc length before the relief rim kept at `frame` thickness.
    pub band_mm: f64,
    /// Relief thickness at `(u, s)`; only called outside the cap and band.
    pub thickness: &'a dyn Fn(f64, f64) -> f32,
    /// Target spacing of the coarse back rings (mm).
    pub back_cell_mm: f64,
}

#[derive(Clone, Copy)]
struct Ring {
    start: u32,
    n: usize,
}

impl Ring {
    #[inline]
    fn id(&self, k: usize) -> u32 {
        self.start + (k % self.n) as u32
    }
}

struct Layout {
    rim: SphereRim,
    /// `(polar angle, nodes)` per relief ring, pole first.
    relief: Vec<(f64, usize)>,
    /// `(polar angle, nodes)` per back ring, pole first.
    back: Vec<(f64, usize)>,
    hole_n: usize,
}

impl Layout {
    /// Ring node counts in profile order: outer skin pole to rim, collar
    /// hole, inner skin rim to pole.
    fn profile(&self, relief_inside: bool) -> Vec<usize> {
        let counts = |rings: &[(f64, usize)]| rings.iter().map(|r| r.1).collect::<Vec<_>>();
        let (outer, mut inner) = if relief_inside {
            (counts(&self.back), counts(&self.relief))
        } else {
            (counts(&self.relief), counts(&self.back))
        };
        inner.reverse();
        let mut seq = outer;
        if self.hole_n > 0 {
            seq.extend([self.hole_n, self.hole_n]);
        }
        seq.extend(inner);
        seq
    }
}

fn ring_count(radius: f64, spacing: f64) -> usize {
    ((TAU * radius / spacing).ceil() as usize).max(8)
}

fn back_spacing(radius: f64, cell: f64, pitch: f64) -> f64 {
    cell.min((8.0 * radius * CHORD_TOLERANCE_MM).sqrt())
        .max(pitch)
}

fn layout(surface: &SphereSurface, pitch: f64, back_cell_mm: f64) -> Result<Layout, SheetError> {
    if !(pitch.is_finite() && pitch > 0.0) {
        return Err(SheetError::InvalidPitch);
    }
    let rim = surface.check()?;
    let r = surface.radius;
    let phi_end = PI - surface.opening;
    // Saturating float casts keep absurd pitches from overflowing; the
    // triangle guard rejects them afterwards.
    let segs = ((r * phi_end / pitch).ceil() as usize).max(4);
    if segs > MAX_TRIANGLES {
        return Err(SheetError::TooManyTriangles {
            requested: segs,
            limit: MAX_TRIANGLES,
        });
    }
    let relief = (0..=segs)
        .map(|k| {
            let phi = phi_end * k as f64 / segs as f64;
            let n = if k == 0 {
                1
            } else {
                ring_count(r * phi.sin(), pitch)
            };
            (phi, n)
        })
        .collect();
    let back_z = if surface.relief_inside {
        rim.outer_z
    } else {
        rim.inner_z
    };
    let back_end = (back_z / r).clamp(-1.0, 1.0).acos();
    let ds = back_spacing(r, back_cell_mm, pitch);
    let bsegs = ((r * back_end / ds).ceil() as usize).max(4);
    let back = (0..=bsegs)
        .map(|k| {
            let phi = back_end * k as f64 / bsegs as f64;
            let n = if k == 0 {
                1
            } else {
                ring_count(r * phi.sin(), ds)
            };
            (phi, n)
        })
        .collect();
    let hole_n = surface.hole_radius.map_or(0, |rh| {
        ring_count(rh, back_spacing(rh, back_cell_mm, pitch))
    });
    Ok(Layout {
        rim,
        relief,
        back,
        hole_n,
    })
}

fn strip_triangles(a: usize, b: usize) -> usize {
    if a == 1 {
        b
    } else if b == 1 {
        a
    } else {
        a + b
    }
}

/// Exact triangle count [`build_sphere`] would produce.
pub fn sphere_triangle_count(
    surface: &SphereSurface,
    pitch: f64,
    back_cell_mm: f64,
) -> Result<usize, SheetError> {
    let lay = layout(surface, pitch, back_cell_mm)?;
    let seq = lay.profile(surface.relief_inside);
    Ok(seq.windows(2).map(|w| strip_triangles(w[0], w[1])).sum())
}

#[inline]
fn theta(u: f64) -> f64 {
    TAU * u + FRAC_PI_2
}

/// Builds the closed shell (genus 0): full-resolution relief rings stitched
/// by zipper strips, coarse back rings, and a flat bottom (plus collar flange)
/// joining the two skins.
pub fn build_sphere(input: &SphereInput, surface: &SphereSurface) -> Result<Mesh, SheetError> {
    let lay = layout(surface, input.pitch, input.back_cell_mm)?;
    let seq = lay.profile(surface.relief_inside);
    let requested: usize = seq.windows(2).map(|w| strip_triangles(w[0], w[1])).sum();
    if requested > MAX_TRIANGLES {
        return Err(SheetError::TooManyTriangles {
            requested,
            limit: MAX_TRIANGLES,
        });
    }
    let r = surface.radius;
    let frame = surface.frame as f32;
    let arc = surface.arc_length();
    let rim = lay.rim;
    let mut mesh = Mesh::with_capacity(seq.iter().sum(), requested);

    let thickness_at = |u: f64, s: f64, forced: bool| -> f32 {
        if forced || s <= input.cap_mm || s >= arc - input.band_mm {
            frame
        } else {
            (input.thickness)(u, s)
        }
    };

    let sign = if surface.relief_inside { -1.0 } else { 1.0 };
    let (relief_z, relief_rho) = if surface.relief_inside {
        (rim.inner_z, rim.inner_radius)
    } else {
        (rim.outer_z, rim.outer_radius)
    };
    let last = lay.relief.len() - 1;
    let mut relief_rings = Vec::with_capacity(lay.relief.len());
    for (j, &(phi, n)) in lay.relief.iter().enumerate() {
        let start = mesh.vertex_count() as u32;
        let s = r * phi;
        if j == 0 {
            mesh.push_vertex([0.0, 0.0, (r + sign * surface.frame) as f32], frame);
        } else {
            let (sp, cp) = phi.sin_cos();
            for i in 0..n {
                let u = i as f64 / n as f64;
                let t = thickness_at(u, s, j == last);
                if !(t.is_finite() && t > 0.0) {
                    return Err(SheetError::NonPositiveThickness { i, j, value: t });
                }
                if surface.relief_inside && t as f64 > r * 0.5 {
                    return Err(SheetError::Sphere(
                        "relief is thicker than half the sphere radius".to_owned(),
                    ));
                }
                let (st, ct) = theta(u).sin_cos();
                let p = if j == last {
                    [relief_rho * ct, relief_rho * st, relief_z]
                } else {
                    let rr = r + sign * t as f64;
                    [rr * sp * ct, rr * sp * st, rr * cp]
                };
                mesh.push_vertex(to_f32(p), t);
            }
        }
        relief_rings.push(Ring { start, n });
    }

    let (back_z, back_rho) = if surface.relief_inside {
        (rim.outer_z, rim.outer_radius)
    } else {
        (rim.inner_z, rim.inner_radius)
    };
    let last = lay.back.len() - 1;
    let mut back_rings = Vec::with_capacity(lay.back.len());
    for (j, &(phi, n)) in lay.back.iter().enumerate() {
        let start = mesh.vertex_count() as u32;
        if j == 0 {
            mesh.push_vertex([0.0, 0.0, r as f32], frame);
        } else {
            let (sp, cp) = phi.sin_cos();
            let s = r * phi;
            for i in 0..n {
                let u = i as f64 / n as f64;
                let (st, ct) = theta(u).sin_cos();
                let p = if j == last {
                    [back_rho * ct, back_rho * st, back_z]
                } else {
                    [r * sp * ct, r * sp * st, r * cp]
                };
                mesh.push_vertex(to_f32(p), thickness_at(u, s, j == last));
            }
        }
        back_rings.push(Ring { start, n });
    }

    let mut hole_rings = Vec::new();
    if let Some(rh) = surface.hole_radius {
        for z in [rim.outer_z, rim.inner_z] {
            let start = mesh.vertex_count() as u32;
            for i in 0..lay.hole_n {
                let (st, ct) = theta(i as f64 / lay.hole_n as f64).sin_cos();
                mesh.push_vertex(to_f32([rh * ct, rh * st, z]), frame);
            }
            hole_rings.push(Ring {
                start,
                n: lay.hole_n,
            });
        }
    }

    let (outer, inner) = if surface.relief_inside {
        (back_rings, relief_rings)
    } else {
        (relief_rings, back_rings)
    };
    let profile: Vec<Ring> = outer
        .into_iter()
        .chain(hole_rings)
        .chain(inner.into_iter().rev())
        .collect();
    for pair in profile.windows(2) {
        zip(&mut mesh, pair[0], pair[1]);
    }
    debug_assert_eq!(mesh.triangle_count(), requested);
    Ok(mesh)
}

/// Stitches two consecutive rings of the profile. Walking the profile from
/// the outer pole to the inner pole with increasing `u` on the left keeps the
/// solid on one side, so every strip uses the same winding (outward normals).
fn zip(mesh: &mut Mesh, prev: Ring, next: Ring) {
    if prev.n == 1 {
        for a in 0..next.n {
            mesh.push_triangle(next.id(a), next.id(a + 1), prev.start);
        }
        return;
    }
    if next.n == 1 {
        for b in 0..prev.n {
            mesh.push_triangle(next.start, prev.id(b + 1), prev.id(b));
        }
        return;
    }
    let (mut a, mut b) = (0, 0);
    while a < next.n || b < prev.n {
        // Advance whichever ring's next node comes first in u (exact integer
        // comparison of (a+1)/next.n against (b+1)/prev.n).
        if a < next.n && (b == prev.n || (a + 1) * prev.n <= (b + 1) * next.n) {
            mesh.push_triangle(next.id(a), next.id(a + 1), prev.id(b));
            a += 1;
        } else {
            mesh.push_triangle(next.id(a), prev.id(b + 1), prev.id(b));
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

    fn cap_volume(r: f64, z: f64) -> f64 {
        // Volume of the ball of radius r above the plane at height z.
        PI * (r - z).powi(2) * (2.0 * r + z) / 3.0
    }

    fn analytic_volume(s: &SphereSurface) -> f64 {
        let (ro, ri) = s.skin_radii();
        let rim = s.rim();
        let hole = s
            .hole_radius
            .map_or(0.0, |rh| PI * rh * rh * (rim.inner_z - rim.outer_z));
        cap_volume(ro, rim.outer_z) - cap_volume(ri, rim.inner_z) - hole
    }

    fn constant(_: f64, _: f64) -> f32 {
        2.0
    }

    fn build(s: &SphereSurface, pitch: f64, back_cell_mm: f64) -> Mesh {
        build_sphere(
            &SphereInput {
                pitch,
                cap_mm: 2.0,
                band_mm: 2.0,
                thickness: &constant,
                back_cell_mm,
            },
            s,
        )
        .unwrap()
    }

    fn surfaces() -> Vec<SphereSurface> {
        let mut out = Vec::new();
        for relief_inside in [true, false] {
            for hole_radius in [None, Some(15.0)] {
                out.push(SphereSurface {
                    radius: 40.0,
                    opening: 50f64.to_radians(),
                    relief_inside,
                    frame: 2.0,
                    hole_radius,
                });
            }
        }
        out
    }

    #[test]
    fn constant_shell_matches_analytic_volume() {
        for s in surfaces() {
            // A back as fine as the relief, so faceting does not mask a wrong solid.
            let m = build(&s, 0.5, 0.5);
            let r = validate(&m);
            assert!(r.is_watertight, "{s:?}: {r:?}");
            assert_eq!(r.genus, Some(0), "{s:?}");
            assert_eq!(r.shells, 1);
            assert_eq!(
                m.triangle_count(),
                sphere_triangle_count(&s, 0.5, 0.5).unwrap()
            );
            let expected = analytic_volume(&s);
            assert!(
                (r.signed_volume - expected).abs() / expected < 2e-3,
                "{s:?}: {} vs {expected}",
                r.signed_volume
            );
            let (min, max) = m.bounds().unwrap();
            assert!((min.z - s.rim().outer_z).abs() < 1e-4);
            assert!((max.z - min.z - s.height()).abs() < 1e-3);
        }
    }

    #[test]
    fn bottom_is_flat() {
        for s in surfaces() {
            let mut m = build(&s, 1.0, 5.0);
            m.center_on_bed();
            let rim = s.rim();
            let on_bed = (0..m.vertex_count() as u32)
                .map(|i| m.vertex(i))
                .filter(|p| p.z.abs() < 1e-4)
                .count();
            let expected_ring = ring_count(rim.outer_radius, back_spacing(40.0, 5.0, 1.0));
            assert!(on_bed >= expected_ring.min(8), "{s:?}");
            if let Some(rh) = s.hole_radius {
                let hole_on_bed = (0..m.vertex_count() as u32)
                    .map(|i| m.vertex(i))
                    .filter(|p| p.z.abs() < 1e-4 && (p.x.hypot(p.y) - rh).abs() < 0.05)
                    .count();
                assert!(hole_on_bed >= 8, "{s:?}");
            }
        }
    }

    #[test]
    fn rejects_bad_geometry() {
        let base = surfaces()[1];
        for s in [
            SphereSurface {
                hole_radius: Some(40.0),
                ..base
            },
            SphereSurface {
                opening: 0.0,
                ..base
            },
            SphereSurface {
                frame: 30.0,
                ..base
            },
            SphereSurface {
                relief_inside: false,
                opening: 5f64.to_radians(),
                hole_radius: None,
                ..base
            },
        ] {
            assert!(
                build_sphere(
                    &SphereInput {
                        pitch: 1.0,
                        cap_mm: 1.0,
                        band_mm: 1.0,
                        thickness: &constant,
                        back_cell_mm: 5.0,
                    },
                    &s
                )
                .is_err(),
                "{s:?}"
            );
        }
        assert!(matches!(
            sphere_triangle_count(&base, 0.001, 5.0),
            Ok(n) if n > MAX_TRIANGLES
        ));
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(40))]
        #[test]
        fn random_spheres_are_watertight(
            radius in 15.0f64..80.0,
            pitch in 0.6f64..3.0,
            opening_deg in 10.0f64..90.0,
            relief_inside in any::<bool>(),
            hole in proptest::option::of(0.1f64..0.9),
            seed in any::<u64>(),
        ) {
            let base = SphereSurface {
                radius,
                opening: opening_deg.to_radians(),
                relief_inside,
                frame: 2.0,
                hole_radius: None,
            };
            let hole_radius = hole.map(|f| 1.0 + f * (base.rim().inner_radius - 2.0));
            let s = SphereSurface { hole_radius, ..base };
            let noise = move |u: f64, v: f64| {
                let mut h = seed ^ (u * 1e6) as u64 ^ ((v * 1e3) as u64).rotate_left(32);
                h ^= h << 13; h ^= h >> 7; h ^= h << 17;
                0.6 + (h % 1000) as f32 / 1000.0 * 2.4
            };
            let input = SphereInput { pitch, cap_mm: 1.0, band_mm: 1.0, thickness: &noise, back_cell_mm: 4.0 };
            let Ok(m) = build_sphere(&input, &s) else {
                // Only geometry the builder rejects up front may fail.
                prop_assert!(s.check().is_err());
                return Ok(());
            };
            let r = validate(&m);
            prop_assert!(r.is_watertight, "{:?} {:?}", s, r);
            prop_assert_eq!(r.genus, Some(0));
            prop_assert_eq!(r.shells, 1);
            prop_assert!(r.signed_volume > 0.0);
        }
    }
}
