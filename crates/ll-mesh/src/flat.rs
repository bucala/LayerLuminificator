use ll_core::{HeightField, Mesh};

/// Hard ceiling on output size so a bad parameter cannot exhaust device memory.
pub const MAX_TRIANGLES: usize = 40_000_000;

#[derive(Clone, Debug, PartialEq)]
pub enum FlatSheetError {
    NonPositiveThickness { i: usize, j: usize, value: f32 },
    TooManyTriangles { requested: usize, limit: usize },
}

impl std::fmt::Display for FlatSheetError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NonPositiveThickness { i, j, value } => {
                write!(
                    f,
                    "thickness must be positive and finite, got {value} at node ({i}, {j})"
                )
            }
            Self::TooManyTriangles { requested, limit } => {
                write!(f, "mesh would have {requested} triangles, limit is {limit}")
            }
        }
    }
}

impl std::error::Error for FlatSheetError {}

/// Triangle count produced by [`flat_sheet`] for a `w × h` node grid.
pub fn flat_sheet_triangle_count(w: usize, h: usize) -> usize {
    let faces = 2 * (w - 1) * (h - 1);
    let walls = 2 * 2 * ((w - 1) + (h - 1));
    2 * faces + walls
}

/// Builds a closed slab lying on the XY plane: back face at z = 0, relief on top
/// at z = thickness. Node (i, j) sits at (i·pitch, j·pitch).
///
/// Vertex layout: relief nodes `[0, w·h)`, back nodes `[w·h, 2·w·h)`, both
/// row-major. Walls reuse the boundary vertices of both layers, so the solid is
/// closed without any vertex welding.
pub fn flat_sheet(thickness: &HeightField) -> Result<Mesh, FlatSheetError> {
    let (w, h) = (thickness.width, thickness.height);
    let tri_count = flat_sheet_triangle_count(w, h);
    if tri_count > MAX_TRIANGLES {
        return Err(FlatSheetError::TooManyTriangles {
            requested: tri_count,
            limit: MAX_TRIANGLES,
        });
    }
    for j in 0..h {
        for i in 0..w {
            let t = thickness.get(i, j);
            if !(t.is_finite() && t > 0.0) {
                return Err(FlatSheetError::NonPositiveThickness { i, j, value: t });
            }
        }
    }

    let n = (w * h) as u32;
    let mut mesh = Mesh::with_capacity(2 * w * h, tri_count);
    let pitch = thickness.pitch;

    for z_top in [true, false] {
        for j in 0..h {
            for i in 0..w {
                let t = thickness.get(i, j);
                let z = if z_top { t } else { 0.0 };
                mesh.push_vertex([(i as f64 * pitch) as f32, (j as f64 * pitch) as f32, z], t);
            }
        }
    }

    let top = |i: usize, j: usize| (j * w + i) as u32;
    let bot = |i: usize, j: usize| n + (j * w + i) as u32;

    for j in 0..h - 1 {
        for i in 0..w - 1 {
            let (a, b, c, d) = (top(i, j), top(i + 1, j), top(i + 1, j + 1), top(i, j + 1));
            // Split along the diagonal with the smaller thickness jump so ridges
            // follow image edges instead of zig-zagging across them.
            let diag_ac = (thickness.get(i, j) - thickness.get(i + 1, j + 1)).abs();
            let diag_bd = (thickness.get(i + 1, j) - thickness.get(i, j + 1)).abs();
            if diag_ac <= diag_bd {
                mesh.push_triangle(a, b, c);
                mesh.push_triangle(a, c, d);
            } else {
                mesh.push_triangle(a, b, d);
                mesh.push_triangle(b, c, d);
            }
            let (a, b, c, d) = (bot(i, j), bot(i + 1, j), bot(i + 1, j + 1), bot(i, j + 1));
            mesh.push_triangle(a, c, b);
            mesh.push_triangle(a, d, c);
        }
    }

    // Perimeter, counter-clockwise seen from +z.
    let mut ring: Vec<(usize, usize)> = Vec::with_capacity(2 * (w + h));
    ring.extend((0..w - 1).map(|i| (i, 0)));
    ring.extend((0..h - 1).map(|j| (w - 1, j)));
    ring.extend((1..w).rev().map(|i| (i, h - 1)));
    ring.extend((1..h).rev().map(|j| (0, j)));
    for k in 0..ring.len() {
        let (pi, pj) = ring[k];
        let (qi, qj) = ring[(k + 1) % ring.len()];
        let (tp, tq, bp, bq) = (top(pi, pj), top(qi, qj), bot(pi, pj), bot(qi, qj));
        mesh.push_triangle(tp, bp, bq);
        mesh.push_triangle(tp, bq, tq);
    }

    debug_assert_eq!(mesh.triangle_count(), tri_count);
    Ok(mesh)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ll_core::validate;
    use proptest::prelude::*;

    #[test]
    fn constant_slab_is_a_box() {
        let hf = HeightField::from_fn(11, 6, 0.5, |_, _| 2.0).unwrap();
        let m = flat_sheet(&hf).unwrap();
        let r = validate(&m);
        assert!(r.is_watertight, "{r:?}");
        assert_eq!(r.genus, Some(0));
        assert_eq!(r.shells, 1);
        assert!((r.signed_volume - 5.0 * 2.5 * 2.0).abs() < 1e-6);
        assert_eq!(m.triangle_count(), flat_sheet_triangle_count(11, 6));
    }

    #[test]
    fn rejects_zero_thickness() {
        let hf = HeightField::from_fn(3, 3, 0.2, |i, j| if i == 1 && j == 1 { 0.0 } else { 1.0 })
            .unwrap();
        assert!(matches!(
            flat_sheet(&hf),
            Err(FlatSheetError::NonPositiveThickness { i: 1, j: 1, .. })
        ));
    }

    #[test]
    fn rejects_oversized_grid() {
        let hf = HeightField {
            width: 5000,
            height: 5000,
            pitch: 0.1,
            data: Vec::new(),
        };
        assert!(matches!(
            flat_sheet(&hf),
            Err(FlatSheetError::TooManyTriangles { .. })
        ));
    }

    proptest! {
        #[test]
        fn random_relief_is_always_watertight(
            w in 2usize..24,
            h in 2usize..24,
            pitch in 0.05f64..1.0,
            seed in any::<u64>(),
        ) {
            let mut state = seed | 1;
            let hf = HeightField::from_fn(w, h, pitch, |_, _| {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                0.6 + (state % 1000) as f32 / 1000.0 * 2.6
            }).unwrap();
            let r = validate(&flat_sheet(&hf).unwrap());
            prop_assert!(r.is_watertight, "{:?}", r);
            prop_assert_eq!(r.genus, Some(0));
        }
    }
}
