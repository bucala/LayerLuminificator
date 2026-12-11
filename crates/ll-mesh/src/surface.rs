/// Maps unrolled sheet coordinates into world space (mm, Z-up).
///
/// `u` runs along the sheet width and `v` along its height, both in mm on the
/// back reference surface; `t` is the offset along the surface normal toward
/// the relief (viewer) side. Implementations must be orientation preserving
/// (positive Jacobian determinant), so triangles wound CCW in `(u, v)` seen
/// from `+t` stay CCW seen from outside.
pub trait Surface {
    fn map(&self, u: f64, v: f64, t: f64) -> [f64; 3];

    /// Longest step along `u` (mm) for which a flat back triangle stays within
    /// the chord tolerance of the true surface.
    fn max_back_step_u(&self) -> f64 {
        f64::INFINITY
    }
}

/// Planar sheet. Upright puts the picture in the XZ plane facing −Y (the
/// usual vertical print orientation); lying puts it on the bed facing +Z.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FlatSurface {
    pub upright: bool,
}

impl Surface for FlatSurface {
    #[inline]
    fn map(&self, u: f64, v: f64, t: f64) -> [f64; 3] {
        if self.upright { [u, -t, v] } else { [u, v, t] }
    }
}

/// Cylindrical arc standing on the bed (axis = Z), relief on the convex side
/// facing −Y. `u` is arc length on the back surface of radius `radius`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ArcSurface {
    pub radius: f64,
    /// Arc length of the back surface (mm); the arc is centred on −Y.
    pub width: f64,
}

/// Maximum distance between a flat back triangle and the true cylinder (mm).
pub const CHORD_TOLERANCE_MM: f64 = 0.01;

impl Surface for ArcSurface {
    #[inline]
    fn map(&self, u: f64, v: f64, t: f64) -> [f64; 3] {
        let phi = (u - self.width * 0.5) / self.radius;
        let r = self.radius + t;
        let (s, c) = phi.sin_cos();
        [r * s, -r * c, v]
    }

    fn max_back_step_u(&self) -> f64 {
        // Sagitta of a chord of length s on radius R is s² / 8R.
        (8.0 * self.radius * CHORD_TOLERANCE_MM).sqrt()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn det(s: &impl Surface, u: f64, v: f64, t: f64) -> f64 {
        let h = 1e-4;
        let p = s.map(u, v, t);
        let d = |q: [f64; 3]| [(q[0] - p[0]) / h, (q[1] - p[1]) / h, (q[2] - p[2]) / h];
        let (a, b, c) = (
            d(s.map(u + h, v, t)),
            d(s.map(u, v + h, t)),
            d(s.map(u, v, t + h)),
        );
        a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0])
            + a[2] * (b[0] * c[1] - b[1] * c[0])
    }

    #[test]
    fn surfaces_preserve_orientation() {
        for upright in [true, false] {
            assert!(det(&FlatSurface { upright }, 3.0, 4.0, 1.0) > 0.0);
        }
        let arc = ArcSurface {
            radius: 80.0,
            width: 120.0,
        };
        for u in [0.0, 60.0, 120.0] {
            assert!(det(&arc, u, 10.0, 2.0) > 0.0);
        }
    }

    #[test]
    fn arc_is_centred_on_minus_y() {
        let arc = ArcSurface {
            radius: 50.0,
            width: 100.0,
        };
        let p = arc.map(50.0, 0.0, 0.0);
        assert!(p[0].abs() < 1e-12 && (p[1] + 50.0).abs() < 1e-12);
        // Viewer at −Y sees increasing u to the right (+X): not mirrored.
        assert!(arc.map(60.0, 0.0, 0.0)[0] > 0.0);
        assert!((arc.max_back_step_u() - 2.0).abs() < 1e-9);
    }
}
