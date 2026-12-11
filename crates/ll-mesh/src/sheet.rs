use ll_core::Mesh;
use spade::{ConstrainedDelaunayTriangulation, Point2, Triangulation};

use crate::surface::Surface;

/// Hard ceiling on output size so a bad parameter cannot exhaust device memory.
pub const MAX_TRIANGLES: usize = 40_000_000;

/// Circular through-hole, centre in sheet coordinates (mm).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Hole {
    pub center: [f64; 2],
    pub radius: f64,
}

/// Grid region replaced by a hole: cells `[i0, i1) × [j0, j1)` are removed and
/// the annulus between the node ring and the circle is triangulated instead.
/// Every node in `[i0, i1] × [j0, j1]` must share one thickness.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct HolePatch {
    pub i0: usize,
    pub i1: usize,
    pub j0: usize,
    pub j1: usize,
}

impl HolePatch {
    pub fn contains_node(&self, i: usize, j: usize) -> bool {
        (self.i0..=self.i1).contains(&i) && (self.j0..=self.j1).contains(&j)
    }

    fn overlaps(&self, other: &HolePatch) -> bool {
        self.i0 <= other.i1 && other.i0 <= self.i1 && self.j0 <= other.j1 && other.j0 <= self.j1
    }
}

/// Node patch for a hole, with at least one pitch of clearance around the
/// circle. Returns `None` when it would touch the sheet edge.
pub fn hole_patch(hole: &Hole, pitch: f64, width: usize, height: usize) -> Option<HolePatch> {
    let [cx, cy] = hole.center;
    let r = hole.radius;
    if !(r.is_finite() && r > 0.0 && cx.is_finite() && cy.is_finite()) {
        return None;
    }
    let i0 = ((cx - r) / pitch).floor() as i64 - 1;
    let i1 = ((cx + r) / pitch).ceil() as i64 + 1;
    let j0 = ((cy - r) / pitch).floor() as i64 - 1;
    let j1 = ((cy + r) / pitch).ceil() as i64 + 1;
    if i0 < 1 || j0 < 1 || i1 > width as i64 - 2 || j1 > height as i64 - 2 {
        return None;
    }
    Some(HolePatch {
        i0: i0 as usize,
        i1: i1 as usize,
        j0: j0 as usize,
        j1: j1 as usize,
    })
}

pub struct SheetInput<'a> {
    /// Nodes along `u`.
    pub width: usize,
    /// Nodes along `v`.
    pub height: usize,
    /// Node spacing (mm) in both directions.
    pub pitch: f64,
    /// Relief offset along the normal for each node, row-major `j * width + i`.
    pub top: &'a [f32],
    /// Back offset per row (piecewise constant; usually 0, negative for feet).
    pub back_rows: &'a [f32],
    pub holes: &'a [Hole],
    /// Target spacing of the coarse back interior (mm).
    pub back_cell_mm: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub enum SheetError {
    TooSmall {
        width: usize,
        height: usize,
    },
    LengthMismatch {
        what: &'static str,
        expected: usize,
        actual: usize,
    },
    InvalidPitch,
    NonPositiveThickness {
        i: usize,
        j: usize,
        value: f32,
    },
    TooManyTriangles {
        requested: usize,
        limit: usize,
    },
    HoleOutOfBounds {
        index: usize,
    },
    HolesOverlap {
        a: usize,
        b: usize,
    },
    HoleNotFlat {
        index: usize,
    },
    Triangulation(String),
    /// The outline reaches the edge of the grid.
    OutlineTouchesEdge,
    /// The solid field has no inside region.
    EmptyOutline,
    /// Relief nodes along a cutout outline must share the edge thickness.
    CutoutEdgeNotFlat,
    /// Sphere geometry that cannot be built (opening, collar or wall).
    Sphere(String),
}

impl std::fmt::Display for SheetError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::TooSmall { width, height } => {
                write!(f, "sheet must be at least 2x2 nodes, got {width}x{height}")
            }
            Self::LengthMismatch {
                what,
                expected,
                actual,
            } => write!(f, "{what}: expected {expected} values, got {actual}"),
            Self::InvalidPitch => write!(f, "pitch must be a positive finite number"),
            Self::NonPositiveThickness { i, j, value } => write!(
                f,
                "thickness must be positive and finite, got {value} at node ({i}, {j})"
            ),
            Self::TooManyTriangles { requested, limit } => {
                write!(f, "mesh would have {requested} triangles, limit is {limit}")
            }
            Self::HoleOutOfBounds { index } => {
                write!(
                    f,
                    "hole {} is too close to the edge of the sheet",
                    index + 1
                )
            }
            Self::HolesOverlap { a, b } => {
                write!(f, "holes {} and {} are too close together", a + 1, b + 1)
            }
            Self::HoleNotFlat { index } => write!(
                f,
                "hole {} must sit on a region of constant thickness",
                index + 1
            ),
            Self::Triangulation(e) => write!(f, "back face triangulation failed: {e}"),
            Self::OutlineTouchesEdge => write!(f, "the outline reaches the edge of the sheet"),
            Self::EmptyOutline => write!(f, "the outline is empty: nothing would be printed"),
            Self::CutoutEdgeNotFlat => {
                write!(
                    f,
                    "the border along the outline must have constant thickness"
                )
            }
            Self::Sphere(m) => f.write_str(m),
        }
    }
}

impl std::error::Error for SheetError {}

/// Triangles in the full-resolution relief layer, the dominant term of the total.
pub fn relief_triangle_count(width: usize, height: usize) -> usize {
    2 * width.saturating_sub(1) * height.saturating_sub(1)
}

struct PreparedHole {
    hole: Hole,
    patch: HolePatch,
    segments: usize,
    top: f32,
    back: f32,
}

/// Builds a closed, consistently wound solid from a relief field.
///
/// Vertex layout: relief nodes `[0, w·h)` (row-major, nodes inside hole
/// patches stay unreferenced), then hole-rim vertices, then back vertices.
pub fn build_sheet(input: &SheetInput, surface: &impl Surface) -> Result<Mesh, SheetError> {
    let (w, h, pitch) = (input.width, input.height, input.pitch);
    if w < 2 || h < 2 {
        return Err(SheetError::TooSmall {
            width: w,
            height: h,
        });
    }
    if !(pitch.is_finite() && pitch > 0.0) {
        return Err(SheetError::InvalidPitch);
    }
    let requested = relief_triangle_count(w, h) + 4 * (w + h);
    if requested > MAX_TRIANGLES {
        return Err(SheetError::TooManyTriangles {
            requested,
            limit: MAX_TRIANGLES,
        });
    }
    check_len("top", w * h, input.top.len())?;
    check_len("back_rows", h, input.back_rows.len())?;
    for j in 0..h {
        let back = input.back_rows[j];
        for i in 0..w {
            let t = input.top[j * w + i] - back;
            if !(t.is_finite() && t > 0.0) {
                return Err(SheetError::NonPositiveThickness { i, j, value: t });
            }
        }
    }
    let holes = prepare_holes(input)?;

    let node = |i: usize, j: usize| j * w + i;
    let mut mesh = Mesh::with_capacity(w * h + w * h / 16, requested + w * h / 8);

    // Relief layer.
    for j in 0..h {
        let v = j as f64 * pitch;
        let back = input.back_rows[j];
        for i in 0..w {
            let t = input.top[node(i, j)];
            let p = surface.map(i as f64 * pitch, v, t as f64);
            mesh.push_vertex(to_f32(p), t - back);
        }
    }

    let removed = removed_cells(w, h, &holes);
    let top = input.top;
    for j in 0..h - 1 {
        for i in 0..w - 1 {
            if removed.as_ref().is_some_and(|m| m[j * (w - 1) + i]) {
                continue;
            }
            let (a, b, c, d) = (
                node(i, j),
                node(i + 1, j),
                node(i + 1, j + 1),
                node(i, j + 1),
            );
            // Split along the diagonal with the smaller thickness jump so ridges
            // follow image edges instead of zig-zagging across them.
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

    // Hole rims on the relief side, stitched to the surrounding node ring.
    let mut top_rims: Vec<Vec<u32>> = Vec::with_capacity(holes.len());
    for ph in &holes {
        let rim: Vec<u32> = rim_points(ph)
            .map(|[u, v]| {
                mesh.push_vertex(to_f32(surface.map(u, v, ph.top as f64)), ph.top - ph.back)
            })
            .collect();
        zipper(&mut mesh, ph, &rim, pitch, w);
        top_rims.push(rim);
    }

    // Back layer: full-resolution boundary ring, full-resolution rows where the
    // back offset steps, hole rims, and a coarse interior; triangulated in the
    // unrolled (u, v) plane.
    let ring = boundary_ring(w, h);
    let mut back_index = vec![u32::MAX; w * h];
    let mut points: Vec<Point2<f64>> = Vec::new();
    let mut ids: Vec<u32> = Vec::new();
    let mut edges: Vec<[usize; 2]> = Vec::new();

    let mut add_node = |i: usize, j: usize, mesh: &mut Mesh| -> usize {
        let k = node(i, j);
        if back_index[k] == u32::MAX {
            let back = input.back_rows[j];
            let p = surface.map(i as f64 * pitch, j as f64 * pitch, back as f64);
            let id = mesh.push_vertex(to_f32(p), input.top[k] - back);
            back_index[k] = points.len() as u32;
            points.push(Point2::new(i as f64 * pitch, j as f64 * pitch));
            ids.push(id);
        }
        back_index[k] as usize
    };

    let ring_cdt: Vec<usize> = ring
        .iter()
        .map(|&(i, j)| add_node(i, j, &mut mesh))
        .collect();
    for k in 0..ring_cdt.len() {
        edges.push([ring_cdt[k], ring_cdt[(k + 1) % ring_cdt.len()]]);
    }
    for j in 0..h - 1 {
        if input.back_rows[j] != input.back_rows[j + 1] {
            for row in [j, j + 1] {
                let line: Vec<usize> = (0..w).map(|i| add_node(i, row, &mut mesh)).collect();
                edges.extend(line.windows(2).map(|p| [p[0], p[1]]));
            }
        }
    }
    let step = |cell: f64| ((cell / pitch).floor() as usize).max(1);
    let ku = step(input.back_cell_mm.min(surface.max_back_step_u()));
    let kv = step(input.back_cell_mm);
    for j in stepped(h, kv) {
        for i in stepped(w, ku) {
            if !holes.iter().any(|ph| ph.patch.contains_node(i, j)) {
                add_node(i, j, &mut mesh);
            }
        }
    }
    let mut back_rims: Vec<Vec<u32>> = Vec::with_capacity(holes.len());
    for ph in &holes {
        let first = points.len();
        let rim: Vec<u32> = rim_points(ph)
            .map(|[u, v]| {
                points.push(Point2::new(u, v));
                let id =
                    mesh.push_vertex(to_f32(surface.map(u, v, ph.back as f64)), ph.top - ph.back);
                ids.push(id);
                id
            })
            .collect();
        let n = rim.len();
        edges.extend((0..n).map(|k| [first + k, first + (k + 1) % n]));
        back_rims.push(rim);
    }

    let expected_vertices = points.len();
    let cdt = ConstrainedDelaunayTriangulation::<Point2<f64>>::bulk_load_cdt(points, edges)
        .map_err(|e| SheetError::Triangulation(format!("{e:?}")))?;
    if cdt.num_vertices() != expected_vertices {
        return Err(SheetError::Triangulation("duplicate back vertices".into()));
    }
    for face in cdt.inner_faces() {
        let [a, b, c] = face.vertices();
        let centroid = {
            let (pa, pb, pc) = (a.position(), b.position(), c.position());
            [(pa.x + pb.x + pc.x) / 3.0, (pa.y + pb.y + pc.y) / 3.0]
        };
        if holes.iter().any(|ph| inside_rim(ph, centroid)) {
            continue;
        }
        let [a, b, c] = [a, b, c].map(|v| ids[v.fix().index()]);
        // The back faces away from the viewer, so flip spade's CCW faces.
        mesh.push_triangle(a, c, b);
    }

    // Outer walls: the ring runs CCW (solid on its left), reusing both layers' vertices.
    for k in 0..ring.len() {
        let (p, q) = (ring[k], ring[(k + 1) % ring.len()]);
        let (tp, tq) = (node(p.0, p.1) as u32, node(q.0, q.1) as u32);
        let (bp, bq) = (
            ids[back_index[node(p.0, p.1)] as usize],
            ids[back_index[node(q.0, q.1)] as usize],
        );
        mesh.push_triangle(tp, bp, bq);
        mesh.push_triangle(tp, bq, tq);
    }
    // Hole walls: the solid lies outside the rim, so walk the rim clockwise.
    for (top_rim, back_rim) in top_rims.iter().zip(&back_rims) {
        let n = top_rim.len();
        for k in 0..n {
            let q = (k + n - 1) % n;
            let (tp, tq, bp, bq) = (top_rim[k], top_rim[q], back_rim[k], back_rim[q]);
            mesh.push_triangle(tp, bp, bq);
            mesh.push_triangle(tp, bq, tq);
        }
    }

    Ok(mesh)
}

fn check_len(what: &'static str, expected: usize, actual: usize) -> Result<(), SheetError> {
    if expected == actual {
        Ok(())
    } else {
        Err(SheetError::LengthMismatch {
            what,
            expected,
            actual,
        })
    }
}

#[inline]
fn to_f32(p: [f64; 3]) -> [f32; 3] {
    [p[0] as f32, p[1] as f32, p[2] as f32]
}

fn prepare_holes(input: &SheetInput) -> Result<Vec<PreparedHole>, SheetError> {
    let (w, h, pitch) = (input.width, input.height, input.pitch);
    let mut out: Vec<PreparedHole> = Vec::with_capacity(input.holes.len());
    for (index, hole) in input.holes.iter().enumerate() {
        let patch = hole_patch(hole, pitch, w, h).ok_or(SheetError::HoleOutOfBounds { index })?;
        let top = input.top[patch.j0 * w + patch.i0];
        let back = input.back_rows[patch.j0];
        let flat = (patch.j0..=patch.j1).all(|j| {
            input.back_rows[j] == back
                && (patch.i0..=patch.i1).all(|i| (input.top[j * w + i] - top).abs() < 1e-6)
        });
        if !flat {
            return Err(SheetError::HoleNotFlat { index });
        }
        if let Some(a) = out.iter().position(|o| o.patch.overlaps(&patch)) {
            return Err(SheetError::HolesOverlap { a, b: index });
        }
        let circumference = std::f64::consts::TAU * hole.radius;
        let segments = ((circumference / pitch).ceil() as usize).clamp(24, 256);
        out.push(PreparedHole {
            hole: *hole,
            patch,
            segments,
            top,
            back,
        });
    }
    Ok(out)
}

fn removed_cells(w: usize, h: usize, holes: &[PreparedHole]) -> Option<Vec<bool>> {
    if holes.is_empty() {
        return None;
    }
    let mut mask = vec![false; (w - 1) * (h - 1)];
    for ph in holes {
        let p = ph.patch;
        for j in p.j0..p.j1 {
            mask[j * (w - 1) + p.i0..j * (w - 1) + p.i1].fill(true);
        }
    }
    Some(mask)
}

/// Rim angles, CCW, offset by half a segment so no vertex sits exactly at ±π.
fn rim_angle(ph: &PreparedHole, k: usize) -> f64 {
    -std::f64::consts::PI + std::f64::consts::TAU * (k as f64 + 0.5) / ph.segments as f64
}

fn rim_points(ph: &PreparedHole) -> impl Iterator<Item = [f64; 2]> + '_ {
    let [cx, cy] = ph.hole.center;
    (0..ph.segments).map(move |k| {
        let (s, c) = rim_angle(ph, k).sin_cos();
        [cx + ph.hole.radius * c, cy + ph.hole.radius * s]
    })
}

fn inside_rim(ph: &PreparedHole, p: [f64; 2]) -> bool {
    let [cx, cy] = ph.hole.center;
    let (dx, dy) = (p[0] - cx, p[1] - cy);
    if dx * dx + dy * dy > ph.hole.radius * ph.hole.radius {
        return false;
    }
    // Exact test against the polygon: inside iff left of every CCW edge.
    let pts: Vec<[f64; 2]> = rim_points(ph).collect();
    (0..pts.len()).all(|k| {
        let (a, b) = (pts[k], pts[(k + 1) % pts.len()]);
        (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0.0
    })
}

/// Triangulates the flat annulus between a hole patch's node ring and its rim
/// by merging both loops in angular order (both are star-shaped around the
/// hole centre, so the fan never overlaps itself).
fn zipper(mesh: &mut Mesh, ph: &PreparedHole, rim: &[u32], pitch: f64, w: usize) {
    let p = ph.patch;
    let mut ring: Vec<(usize, usize)> = Vec::new();
    ring.extend((p.i0..p.i1).map(|i| (i, p.j0)));
    ring.extend((p.j0..p.j1).map(|j| (p.i1, j)));
    ring.extend((p.i0 + 1..=p.i1).rev().map(|i| (i, p.j1)));
    ring.extend((p.j0 + 1..=p.j1).rev().map(|j| (p.i0, j)));

    let [cx, cy] = ph.hole.center;
    let angle = |&(i, j): &(usize, usize)| (j as f64 * pitch - cy).atan2(i as f64 * pitch - cx);
    let start = (0..ring.len())
        .min_by(|&a, &b| angle(&ring[a]).total_cmp(&angle(&ring[b])))
        .unwrap();
    ring.rotate_left(start);

    let tau = std::f64::consts::TAU;
    let mut outer_angles: Vec<f64> = ring.iter().map(angle).collect();
    for k in 1..outer_angles.len() {
        while outer_angles[k] < outer_angles[k - 1] {
            outer_angles[k] += tau;
        }
    }
    outer_angles.push(outer_angles[0] + tau);
    let inner_angles: Vec<f64> = (0..=ph.segments)
        .map(|k| rim_angle(ph, k % ph.segments) + if k == ph.segments { tau } else { 0.0 })
        .collect();

    let outer: Vec<u32> = ring.iter().map(|&(i, j)| (j * w + i) as u32).collect();
    let (no, ni) = (outer.len(), rim.len());
    let (mut a, mut b) = (0, 0);
    while a < no || b < ni {
        if a < no && (b == ni || outer_angles[a + 1] <= inner_angles[b + 1]) {
            mesh.push_triangle(outer[a], outer[(a + 1) % no], rim[b % ni]);
            a += 1;
        } else {
            mesh.push_triangle(outer[a % no], rim[(b + 1) % ni], rim[b]);
            b += 1;
        }
    }
}

/// Perimeter nodes, counter-clockwise in (u, v).
fn boundary_ring(w: usize, h: usize) -> Vec<(usize, usize)> {
    let mut ring = Vec::with_capacity(2 * (w + h));
    ring.extend((0..w - 1).map(|i| (i, 0)));
    ring.extend((0..h - 1).map(|j| (w - 1, j)));
    ring.extend((1..w).rev().map(|i| (i, h - 1)));
    ring.extend((1..h).rev().map(|j| (0, j)));
    ring
}

/// `0, k, 2k, …` plus the last index.
fn stepped(n: usize, k: usize) -> impl Iterator<Item = usize> {
    (0..n)
        .step_by(k)
        .chain((!(n - 1).is_multiple_of(k)).then_some(n - 1))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::surface::{ArcSurface, FlatSurface};
    use ll_core::validate;
    use proptest::prelude::*;

    fn input<'a>(
        w: usize,
        h: usize,
        pitch: f64,
        top: &'a [f32],
        back: &'a [f32],
        holes: &'a [Hole],
    ) -> SheetInput<'a> {
        SheetInput {
            width: w,
            height: h,
            pitch,
            top,
            back_rows: back,
            holes,
            back_cell_mm: 5.0,
        }
    }

    const LYING: FlatSurface = FlatSurface { upright: false };

    #[test]
    fn constant_slab_is_a_box() {
        let (w, h) = (101, 61);
        let top = vec![2.0; w * h];
        let back = vec![0.0; h];
        let m = build_sheet(&input(w, h, 0.5, &top, &back, &[]), &LYING).unwrap();
        let r = validate(&m);
        assert!(r.is_watertight, "{r:?}");
        assert_eq!(r.genus, Some(0));
        assert!((r.signed_volume - 50.0 * 30.0 * 2.0).abs() < 1e-3);
        // The coarse back is far smaller than the relief layer.
        assert!(m.triangle_count() < relief_triangle_count(w, h) + 4 * (w + h) + 1000);
    }

    #[test]
    fn upright_and_arc_are_watertight() {
        let (w, h) = (81, 41);
        let top: Vec<f32> = (0..w * h).map(|k| 1.0 + (k % 7) as f32 * 0.3).collect();
        let back = vec![0.0; h];
        let inp = input(w, h, 0.5, &top, &back, &[]);
        for m in [
            build_sheet(&inp, &FlatSurface { upright: true }).unwrap(),
            build_sheet(
                &inp,
                &ArcSurface {
                    radius: 30.0,
                    width: 40.0,
                },
            )
            .unwrap(),
        ] {
            let r = validate(&m);
            assert!(r.is_watertight, "{r:?}");
            assert_eq!(r.genus, Some(0));
        }
    }

    #[test]
    fn holes_add_genus() {
        let (w, h, pitch) = (121, 81, 0.25);
        let top = vec![2.4; w * h];
        let back = vec![0.0; h];
        let holes = [
            Hole {
                center: [8.0, 15.0],
                radius: 2.0,
            },
            Hole {
                center: [22.0, 15.0],
                radius: 1.6,
            },
        ];
        let m = build_sheet(&input(w, h, pitch, &top, &back, &holes), &LYING).unwrap();
        let r = validate(&m);
        assert!(r.is_watertight, "{r:?}");
        assert_eq!(r.genus, Some(2));
        let hole_area: f64 = holes
            .iter()
            .map(|h| std::f64::consts::PI * h.radius * h.radius)
            .sum();
        let expected = (30.0 * 20.0 - hole_area) * 2.4;
        assert!((r.signed_volume - expected).abs() / expected < 2e-3);
    }

    #[test]
    fn stepped_back_for_feet() {
        let (w, h) = (61, 41);
        let back: Vec<f32> = (0..h).map(|j| if j < 6 { -3.0 } else { 0.0 }).collect();
        let top: Vec<f32> = (0..w * h)
            .map(|k| {
                if k / w < 6 {
                    5.0
                } else {
                    1.0 + (k % 5) as f32 * 0.4
                }
            })
            .collect();
        let m = build_sheet(
            &input(w, h, 0.5, &top, &back, &[]),
            &FlatSurface { upright: true },
        )
        .unwrap();
        let r = validate(&m);
        assert!(r.is_watertight, "{r:?}");
    }

    #[test]
    fn rejects_bad_holes_and_thickness() {
        let (w, h) = (41, 41);
        let back = vec![0.0; h];
        let flat = vec![2.0; w * h];
        let edge = [Hole {
            center: [0.5, 10.0],
            radius: 1.0,
        }];
        assert_eq!(
            build_sheet(&input(w, h, 0.5, &flat, &back, &edge), &LYING).unwrap_err(),
            SheetError::HoleOutOfBounds { index: 0 }
        );
        let close = [
            Hole {
                center: [8.0, 10.0],
                radius: 1.5,
            },
            Hole {
                center: [10.5, 10.0],
                radius: 1.0,
            },
        ];
        assert_eq!(
            build_sheet(&input(w, h, 0.5, &flat, &back, &close), &LYING).unwrap_err(),
            SheetError::HolesOverlap { a: 0, b: 1 }
        );
        let bumpy: Vec<f32> = (0..w * h).map(|k| 1.0 + (k % 3) as f32).collect();
        assert_eq!(
            build_sheet(&input(w, h, 0.5, &bumpy, &back, &close[..1]), &LYING).unwrap_err(),
            SheetError::HoleNotFlat { index: 0 }
        );
        let mut zero = flat.clone();
        zero[5 * w + 5] = 0.0;
        assert!(matches!(
            build_sheet(&input(w, h, 0.5, &zero, &back, &[]), &LYING),
            Err(SheetError::NonPositiveThickness { i: 5, j: 5, .. })
        ));
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(48))]
        #[test]
        fn random_sheets_are_watertight(
            w in 12usize..60,
            h in 12usize..60,
            pitch in 0.1f64..0.8,
            seed in any::<u64>(),
            hole in any::<bool>(),
            foot in 0usize..4,
            arc in proptest::option::of(20f64..170.0),
        ) {
            let mut state = seed | 1;
            let mut rnd = move || {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                (state % 1000) as f32 / 1000.0
            };
            let mut top: Vec<f32> = (0..w * h).map(|_| 0.6 + rnd() * 2.6).collect();
            let back: Vec<f32> = (0..h).map(|j| if j < foot { -1.5 } else { 0.0 }).collect();
            let mut holes = Vec::new();
            if hole {
                let r = (w.min(h) as f64 * pitch * 0.12).max(pitch);
                let hl = Hole { center: [w as f64 * pitch * 0.5, (h - 1) as f64 * pitch - r - 2.5 * pitch], radius: r };
                if let Some(p) = hole_patch(&hl, pitch, w, h)
                    && p.j0 > foot
                {
                    for j in p.j0..=p.j1 { for i in p.i0..=p.i1 { top[j * w + i] = 3.2; } }
                    holes.push(hl);
                }
            }
            let inp = input(w, h, pitch, &top, &back, &holes);
            let m = match arc {
                Some(deg) => {
                    let width = (w - 1) as f64 * pitch;
                    build_sheet(&inp, &ArcSurface { radius: width / deg.to_radians(), width }).unwrap()
                }
                None => build_sheet(&inp, &FlatSurface { upright: true }).unwrap(),
            };
            let r = validate(&m);
            prop_assert!(r.is_watertight, "{:?}", r);
            prop_assert_eq!(r.genus, Some(holes.len() as i64));
        }
    }
}
