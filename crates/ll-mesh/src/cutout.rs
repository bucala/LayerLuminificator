use std::collections::HashMap;

use ll_core::Mesh;
use spade::handles::FixedVertexHandle;
use spade::{ConstrainedDelaunayTriangulation, Point2, Triangulation};

use crate::sheet::{MAX_TRIANGLES, SheetError};
use crate::surface::Surface;

/// Relief sheet with an arbitrary outline (silhouettes, presets, tabs).
pub struct CutoutInput<'a> {
    /// Nodes along `u`.
    pub width: usize,
    /// Nodes along `v`.
    pub height: usize,
    /// Node spacing (mm).
    pub pitch: f64,
    /// Relief offset per node, row-major `j * width + i`.
    pub top: &'a [f32],
    /// Distance-like field in mm, negative inside the solid. The outline is its
    /// zero contour; every node on the grid border must be positive.
    pub solid: &'a [f32],
    /// Thickness of the flat band along the outline. Nodes within about three
    /// pitches inside the outline must have exactly this relief value.
    pub edge_thickness: f32,
    /// Target spacing of the coarse back interior (mm).
    pub back_cell_mm: f64,
}

/// Inset of the full-resolution relief from the outline, in pitches.
const RELIEF_INSET: f64 = 1.0;
/// Minimum distance of a contour point from a grid node, in pitches.
const T_MARGIN: f64 = 0.02;

/// Builds a closed solid whose outline is the zero contour of `solid`.
///
/// Cells at least [`RELIEF_INSET`] pitches inside the outline keep the full
/// resolution relief; the flat band between them and the outline, the back
/// and the walls are built from a constrained Delaunay triangulation.
pub fn build_cutout(input: &CutoutInput, surface: &impl Surface) -> Result<Mesh, SheetError> {
    let (w, h, pitch) = (input.width, input.height, input.pitch);
    if w < 3 || h < 3 {
        return Err(SheetError::TooSmall {
            width: w,
            height: h,
        });
    }
    if !(pitch.is_finite() && pitch > 0.0) {
        return Err(SheetError::InvalidPitch);
    }
    for (what, len) in [("top", input.top.len()), ("solid", input.solid.len())] {
        if len != w * h {
            return Err(SheetError::LengthMismatch {
                what,
                expected: w * h,
                actual: len,
            });
        }
    }
    let requested = 2 * (w - 1) * (h - 1) + 8 * (w + h);
    if requested > MAX_TRIANGLES {
        return Err(SheetError::TooManyTriangles {
            requested,
            limit: MAX_TRIANGLES,
        });
    }
    // Zero is treated as outside so no contour vertex lands exactly on a node.
    let g: Vec<f32> = input
        .solid
        .iter()
        .map(|&v| {
            if v.is_nan() || v >= 0.0 {
                v.max(1e-6)
            } else {
                v
            }
        })
        .collect();
    let border_inside = (0..w)
        .flat_map(|i| [(i, 0), (i, h - 1)])
        .chain((0..h).flat_map(|j| [(0, j), (w - 1, j)]))
        .any(|(i, j)| g[j * w + i] < 0.0);
    if border_inside {
        return Err(SheetError::OutlineTouchesEdge);
    }
    for (k, &t) in input.top.iter().enumerate() {
        if g[k] < 0.0 && !(t.is_finite() && t > 0.0) {
            return Err(SheetError::NonPositiveThickness {
                i: k % w,
                j: k / w,
                value: t,
            });
        }
    }

    let outlines = contour_loops(&g, w, h, pitch);
    if outlines.is_empty() {
        return Err(SheetError::EmptyOutline);
    }
    let cells = relief_cells(&g, w, h, (RELIEF_INSET * pitch) as f32);
    let stairs = staircase_loops(&cells, w, h);
    let flat = input.edge_thickness;
    for &k in stairs.iter().flatten() {
        if (input.top[k] - flat).abs() > 1e-5 {
            return Err(SheetError::CutoutEdgeNotFlat);
        }
    }

    let node = |i: usize, j: usize| j * w + i;
    let mut mesh = Mesh::with_capacity(w * h, requested);
    // Every node gets a vertex so relief indices equal node indices; nodes
    // outside the relief stay unreferenced and are dropped by compaction.
    for j in 0..h {
        for i in 0..w {
            let t = input.top[node(i, j)];
            let t = if t.is_finite() { t } else { flat };
            mesh.push_vertex(
                to_f32(surface.map(i as f64 * pitch, j as f64 * pitch, t as f64)),
                t,
            );
        }
    }
    let top = input.top;
    for j in 0..h - 1 {
        for i in 0..w - 1 {
            if !cells[j * (w - 1) + i] {
                continue;
            }
            let (a, b, c, d) = (
                node(i, j),
                node(i + 1, j),
                node(i + 1, j + 1),
                node(i, j + 1),
            );
            let [a, b, c, d] = [a, b, c, d].map(|k| k as u32);
            if (top[a as usize] - top[c as usize]).abs()
                <= (top[b as usize] - top[d as usize]).abs()
            {
                mesh.push_triangle(a, b, c);
                mesh.push_triangle(a, c, d);
            } else {
                mesh.push_triangle(a, b, d);
                mesh.push_triangle(b, c, d);
            }
        }
    }

    // Flat band between the relief staircase and the outline.
    let mut top_outline: Vec<Vec<u32>> = Vec::with_capacity(outlines.len());
    {
        let mut points: Vec<Point2<f64>> = Vec::new();
        let mut ids: Vec<u32> = Vec::new();
        let mut edges: Vec<[usize; 2]> = Vec::new();
        let mut keep_left: Vec<bool> = Vec::new();
        for lp in &stairs {
            let first = points.len();
            for &k in lp {
                points.push(Point2::new((k % w) as f64 * pitch, (k / w) as f64 * pitch));
                ids.push(k as u32);
            }
            let n = lp.len();
            edges.extend((0..n).map(|q| [first + q, first + (q + 1) % n]));
            keep_left.extend(std::iter::repeat_n(false, n));
        }
        for lp in &outlines {
            let first = points.len();
            let mut loop_ids = Vec::with_capacity(lp.len());
            for &[u, v] in lp {
                points.push(Point2::new(u, v));
                let id = mesh.push_vertex(to_f32(surface.map(u, v, flat as f64)), flat);
                ids.push(id);
                loop_ids.push(id);
            }
            let n = lp.len();
            edges.extend((0..n).map(|q| [first + q, first + (q + 1) % n]));
            keep_left.extend(std::iter::repeat_n(true, n));
            top_outline.push(loop_ids);
        }
        for tri in triangulate(points, edges, &keep_left)? {
            mesh.push_triangle(ids[tri[0]], ids[tri[1]], ids[tri[2]]);
        }
    }

    // Back: outline plus a coarse interior grid.
    let mut back_outline: Vec<Vec<u32>> = Vec::with_capacity(outlines.len());
    {
        let mut points: Vec<Point2<f64>> = Vec::new();
        let mut ids: Vec<u32> = Vec::new();
        let mut edges: Vec<[usize; 2]> = Vec::new();
        for lp in &outlines {
            let first = points.len();
            let mut loop_ids = Vec::with_capacity(lp.len());
            for &[u, v] in lp {
                points.push(Point2::new(u, v));
                let id = mesh.push_vertex(to_f32(surface.map(u, v, 0.0)), flat);
                ids.push(id);
                loop_ids.push(id);
            }
            let n = lp.len();
            edges.extend((0..n).map(|q| [first + q, first + (q + 1) % n]));
            back_outline.push(loop_ids);
        }
        let step = |cell: f64| ((cell / pitch).floor() as usize).max(1);
        let ku = step(input.back_cell_mm.min(surface.max_back_step_u()));
        let kv = step(input.back_cell_mm);
        let keep_off = -(0.5 * pitch) as f32;
        for j in (0..h).step_by(kv) {
            for i in (0..w).step_by(ku) {
                let k = node(i, j);
                if g[k] <= keep_off {
                    let (u, v) = (i as f64 * pitch, j as f64 * pitch);
                    points.push(Point2::new(u, v));
                    ids.push(mesh.push_vertex(to_f32(surface.map(u, v, 0.0)), top[k]));
                }
            }
        }
        let keep_left = vec![true; edges.len()];
        for tri in triangulate(points, edges, &keep_left)? {
            mesh.push_triangle(ids[tri[0]], ids[tri[2]], ids[tri[1]]);
        }
    }

    // Walls: outline loops have the solid on their left.
    for (t, b) in top_outline.iter().zip(&back_outline) {
        let n = t.len();
        for p in 0..n {
            let q = (p + 1) % n;
            mesh.push_triangle(t[p], b[p], b[q]);
            mesh.push_triangle(t[p], b[q], t[q]);
        }
    }
    mesh.compact();
    Ok(mesh)
}

#[inline]
fn to_f32(p: [f64; 3]) -> [f32; 3] {
    [p[0] as f32, p[1] as f32, p[2] as f32]
}

/// Triangulates the constrained points and keeps the faces on the chosen
/// side of each constraint (`keep_left[e]` for edge `e`, directed as given),
/// flooding that choice across unconstrained edges. Classifying by topology
/// rather than by point-in-polygon tests keeps slivers along nearly
/// collinear outline runs on the same side as their walls.
fn triangulate(
    points: Vec<Point2<f64>>,
    edges: Vec<[usize; 2]>,
    keep_left: &[bool],
) -> Result<Vec<[usize; 3]>, SheetError> {
    let n = points.len();
    let cdt = ConstrainedDelaunayTriangulation::<Point2<f64>>::bulk_load_cdt(points, edges.clone())
        .map_err(|e| SheetError::Triangulation(format!("{e:?}")))?;
    if cdt.num_vertices() != n {
        return Err(SheetError::Triangulation(
            "duplicate outline vertices".into(),
        ));
    }
    // 0 unknown, 1 keep, 2 drop; indexed by face handle index.
    let mut state = vec![0u8; cdt.num_all_faces()];
    let mut queue = Vec::new();
    for (&[a, b], &left) in edges.iter().zip(keep_left) {
        let Some(e) = cdt.get_edge_from_neighbors(
            FixedVertexHandle::from_index(a),
            FixedVertexHandle::from_index(b),
        ) else {
            continue;
        };
        for (face, keep) in [(e.face(), left), (e.rev().face(), !left)] {
            if let Some(f) = face.as_inner() {
                let k = f.fix().index();
                if state[k] == 0 {
                    state[k] = if keep { 1 } else { 2 };
                    queue.push(f.fix());
                }
            }
        }
    }
    while let Some(fix) = queue.pop() {
        let face = cdt.face(fix);
        let s = state[fix.index()];
        for e in face.adjacent_edges() {
            if e.is_constraint_edge() {
                continue;
            }
            if let Some(nb) = e.rev().face().as_inner() {
                let k = nb.fix().index();
                if state[k] == 0 {
                    state[k] = s;
                    queue.push(nb.fix());
                }
            }
        }
    }
    Ok(cdt
        .inner_faces()
        .filter(|f| state[f.fix().index()] == 1)
        .map(|f| f.vertices().map(|v| v.fix().index()))
        .collect())
}
/// Cells whose four nodes are at least `margin` inside, with diagonal-only
/// contacts removed so the region's boundary is a set of simple loops.
fn relief_cells(g: &[f32], w: usize, h: usize, margin: f32) -> Vec<bool> {
    let cw = w - 1;
    let mut cells: Vec<bool> = (0..cw * (h - 1))
        .map(|c| {
            let (i, j) = (c % cw, c / cw);
            [(i, j), (i + 1, j), (i, j + 1), (i + 1, j + 1)]
                .iter()
                .all(|&(a, b)| g[b * w + a] <= -margin)
        })
        .collect();
    loop {
        let mut changed = false;
        for j in 1..h - 1 {
            for i in 1..w - 1 {
                let (sw, se, nw, ne) = (
                    (j - 1) * cw + i - 1,
                    (j - 1) * cw + i,
                    j * cw + i - 1,
                    j * cw + i,
                );
                if cells[sw] && cells[ne] && !cells[se] && !cells[nw] {
                    cells[ne] = false;
                    changed = true;
                } else if cells[se] && cells[nw] && !cells[sw] && !cells[ne] {
                    cells[nw] = false;
                    changed = true;
                }
            }
        }
        if !changed {
            return cells;
        }
    }
}

/// Boundary loops of the relief cell region as node indices, region on the left.
fn staircase_loops(cells: &[bool], w: usize, h: usize) -> Vec<Vec<usize>> {
    let cw = w - 1;
    let cell = |i: isize, j: isize| {
        i >= 0
            && j >= 0
            && (i as usize) < cw
            && (j as usize) < h - 1
            && cells[j as usize * cw + i as usize]
    };
    let node = |i: usize, j: usize| j * w + i;
    let mut next = vec![usize::MAX; w * h];
    for j in 0..h - 1 {
        for i in 0..cw {
            if !cells[j * cw + i] {
                continue;
            }
            let (ii, jj) = (i as isize, j as isize);
            if !cell(ii, jj - 1) {
                next[node(i, j)] = node(i + 1, j);
            }
            if !cell(ii + 1, jj) {
                next[node(i + 1, j)] = node(i + 1, j + 1);
            }
            if !cell(ii, jj + 1) {
                next[node(i + 1, j + 1)] = node(i, j + 1);
            }
            if !cell(ii - 1, jj) {
                next[node(i, j + 1)] = node(i, j);
            }
        }
    }
    let mut loops = Vec::new();
    for start in 0..w * h {
        if next[start] == usize::MAX {
            continue;
        }
        let mut lp = Vec::new();
        let mut k = start;
        while next[k] != usize::MAX {
            lp.push(k);
            let n = next[k];
            next[k] = usize::MAX;
            k = n;
        }
        loops.push(lp);
    }
    loops
}

/// Zero contour of the node field as closed loops in (u, v) mm, with the
/// negative side on the left of each loop.
fn contour_loops(g: &[f32], w: usize, h: usize, pitch: f64) -> Vec<Vec<[f64; 2]>> {
    let horizontal = (w - 1) * h;
    let edge_h = |i: usize, j: usize| (j * (w - 1) + i) as u32;
    let edge_v = |i: usize, j: usize| (horizontal + j * w + i) as u32;
    let point = |e: u32| -> [f64; 2] {
        let e = e as usize;
        let ((i0, j0), (i1, j1)) = if e < horizontal {
            let (i, j) = (e % (w - 1), e / (w - 1));
            ((i, j), (i + 1, j))
        } else {
            let k = e - horizontal;
            let (i, j) = (k % w, k / w);
            ((i, j), (i, j + 1))
        };
        let (a, b) = (g[j0 * w + i0] as f64, g[j1 * w + i1] as f64);
        // Keeping points off the nodes makes every contour point distinct, so
        // loops never pinch and the triangulations have no slivers.
        let t = (a / (a - b)).clamp(T_MARGIN, 1.0 - T_MARGIN);
        [
            (i0 as f64 + t * (i1 as f64 - i0 as f64)) * pitch,
            (j0 as f64 + t * (j1 as f64 - j0 as f64)) * pitch,
        ]
    };

    let mut next: HashMap<u32, u32> = HashMap::new();
    for j in 0..h - 1 {
        for i in 0..w - 1 {
            let corners = [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)];
            let v = corners.map(|(a, b)| g[b * w + a]);
            let inside = v.map(|x| x < 0.0);
            let mask = inside
                .iter()
                .enumerate()
                .fold(0u8, |m, (k, &b)| m | ((b as u8) << k));
            if mask == 0 || mask == 15 {
                continue;
            }
            // Edges: 0 bottom (a-b), 1 right (b-c), 2 top (d-c), 3 left (a-d).
            let edges = [
                edge_h(i, j),
                edge_v(i + 1, j),
                edge_h(i, j + 1),
                edge_v(i, j),
            ];
            // Corner k touches edges (k+3)%4 and k.
            let around = |k: usize| [(k + 3) % 4, k];
            let mut segs: Vec<([usize; 2], usize)> = Vec::with_capacity(2);
            match mask.count_ones() {
                1 | 3 => {
                    let odd_in = mask.count_ones() == 1;
                    let k = (0..4).find(|&k| inside[k] == odd_in).unwrap();
                    segs.push((around(k), k));
                }
                _ if mask == 0b0101 || mask == 0b1010 => {
                    let centre = v.iter().map(|&x| x as f64).sum::<f64>() < 0.0;
                    // Isolate the corners whose state differs from the centre.
                    for (k, &corner) in inside.iter().enumerate() {
                        if corner != centre {
                            segs.push((around(k), k));
                        }
                    }
                }
                _ => {
                    // Two adjacent corners inside: the line separates the pairs.
                    let k = (0..4).find(|&k| inside[k] && inside[(k + 1) % 4]).unwrap();
                    segs.push(([(k + 3) % 4, (k + 1) % 4], k));
                }
            }
            for (pair, test) in segs {
                let (ea, eb) = (edges[pair[0]], edges[pair[1]]);
                let (pa, pb) = (point(ea), point(eb));
                let (ci, cj) = corners[test];
                let c = [ci as f64 * pitch, cj as f64 * pitch];
                let cross = (pb[0] - pa[0]) * (c[1] - pa[1]) - (pb[1] - pa[1]) * (c[0] - pa[0]);
                // The test corner must be on the left exactly when it is inside.
                let (s, e) = if (cross > 0.0) == inside[test] {
                    (ea, eb)
                } else {
                    (eb, ea)
                };
                next.insert(s, e);
            }
        }
    }

    let min_gap = 1e-4 * pitch;
    let mut loops = Vec::new();
    let mut starts: Vec<u32> = next.keys().copied().collect();
    starts.sort_unstable();
    for start in starts {
        if !next.contains_key(&start) {
            continue;
        }
        let mut lp: Vec<[f64; 2]> = Vec::new();
        let mut e = start;
        while let Some(n) = next.remove(&e) {
            let p = point(e);
            if lp
                .last()
                .is_none_or(|q: &[f64; 2]| (q[0] - p[0]).hypot(q[1] - p[1]) > min_gap)
            {
                lp.push(p);
            }
            e = n;
        }
        while lp.len() > 1 {
            let (a, b) = (lp[0], lp[lp.len() - 1]);
            if (a[0] - b[0]).hypot(a[1] - b[1]) > min_gap {
                break;
            }
            lp.pop();
        }
        if lp.len() >= 3 {
            loops.push(lp);
        }
    }
    loops
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::surface::{ArcSurface, FlatSurface};
    use ll_core::validate;
    use proptest::prelude::*;

    /// Disc of radius `r` (mm) with an optional concentric hole, flat band of
    /// `band` mm along every edge, random relief inside.
    fn disc(w: usize, pitch: f64, r: f64, hole: f64, seed: u64) -> (Vec<f32>, Vec<f32>) {
        let c = (w - 1) as f64 * pitch * 0.5;
        let mut state = seed | 1;
        let mut solid = vec![0f32; w * w];
        let mut top = vec![0f32; w * w];
        for j in 0..w {
            for i in 0..w {
                let d = (i as f64 * pitch - c).hypot(j as f64 * pitch - c);
                let s = if hole > 0.0 {
                    (d - r).max(hole - d)
                } else {
                    d - r
                };
                solid[j * w + i] = s as f32;
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                top[j * w + i] = if s > -3.5 * pitch {
                    2.0
                } else {
                    0.8 + (state % 1000) as f32 / 1000.0 * 2.2
                };
            }
        }
        (solid, top)
    }

    fn input<'a>(w: usize, pitch: f64, top: &'a [f32], solid: &'a [f32]) -> CutoutInput<'a> {
        CutoutInput {
            width: w,
            height: w,
            pitch,
            top,
            solid,
            edge_thickness: 2.0,
            back_cell_mm: 4.0,
        }
    }

    #[test]
    fn disc_volume_and_genus() {
        let (w, pitch, r) = (201, 0.25, 20.0);
        let solid: Vec<f32> = {
            let c = 25.0;
            (0..w * w)
                .map(|k| {
                    ((k % w) as f64 * pitch - c).hypot((k / w) as f64 * pitch - c) as f32 - r as f32
                })
                .collect()
        };
        let top = vec![2.0f32; w * w];
        let m = build_cutout(
            &input(w, pitch, &top, &solid),
            &FlatSurface { upright: false },
        )
        .unwrap();
        let rep = validate(&m);
        assert!(rep.is_watertight, "{rep:?}");
        assert_eq!(rep.genus, Some(0));
        let expected = std::f64::consts::PI * r * r * 2.0;
        assert!(
            (rep.signed_volume - expected).abs() / expected < 2e-3,
            "{} vs {expected}",
            rep.signed_volume
        );
    }

    #[test]
    fn ring_has_genus_one_and_rejects_bumpy_edges() {
        let (w, pitch) = (161, 0.25);
        let (solid, top) = disc(w, pitch, 18.0, 6.0, 7);
        let m = build_cutout(
            &input(w, pitch, &top, &solid),
            &FlatSurface { upright: true },
        )
        .unwrap();
        let rep = validate(&m);
        assert!(rep.is_watertight, "{rep:?}");
        assert_eq!(rep.genus, Some(1));

        let bumpy: Vec<f32> = top
            .iter()
            .enumerate()
            .map(|(k, &t)| t + (k % 3) as f32 * 0.1)
            .collect();
        assert_eq!(
            build_cutout(
                &input(w, pitch, &bumpy, &solid),
                &FlatSurface { upright: true }
            )
            .unwrap_err(),
            SheetError::CutoutEdgeNotFlat
        );
        let full = vec![-1f32; w * w];
        assert_eq!(
            build_cutout(
                &input(w, pitch, &top, &full),
                &FlatSurface { upright: true }
            )
            .unwrap_err(),
            SheetError::OutlineTouchesEdge
        );
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(40))]
        #[test]
        fn random_blobs_are_watertight(
            w in 30usize..90,
            pitch in 0.1f64..0.6,
            seed in any::<u64>(),
            blobs in 1usize..5,
            arc in proptest::option::of(40f64..160.0),
        ) {
            // Union of random discs (min of distances) minus nothing: may form
            // several shells or holes; the validator's genus must match the
            // outline topology, so only check watertightness here.
            let size = (w - 1) as f64 * pitch;
            let mut state = seed | 1;
            let mut rnd = move || { state ^= state << 13; state ^= state >> 7; state ^= state << 17; (state % 10_000) as f64 / 10_000.0 };
            let discs: Vec<(f64, f64, f64)> = (0..blobs).map(|_| {
                let r = size * (0.12 + 0.18 * rnd());
                let m = r + 2.0 * pitch;
                (m + rnd() * (size - 2.0 * m).max(0.0), m + rnd() * (size - 2.0 * m).max(0.0), r)
            }).collect();
            let mut solid = vec![0f32; w * w];
            let mut top = vec![0f32; w * w];
            for j in 0..w { for i in 0..w {
                let (u, v) = (i as f64 * pitch, j as f64 * pitch);
                let s = discs.iter().map(|&(cx, cy, r)| (u - cx).hypot(v - cy) - r).fold(f64::INFINITY, f64::min);
                solid[j * w + i] = s as f32;
                top[j * w + i] = if s > -3.5 * pitch { 2.0 } else { 0.8 + rnd() as f32 * 2.2 };
            }}
            let inp = input(w, pitch, &top, &solid);
            let m = match arc {
                Some(deg) => build_cutout(&inp, &ArcSurface { radius: size / deg.to_radians(), width: size }),
                None => build_cutout(&inp, &FlatSurface { upright: true }),
            };
            let m = match m { Ok(m) => m, Err(SheetError::OutlineTouchesEdge) => return Ok(()), Err(e) => panic!("{e}") };
            let r = validate(&m);
            prop_assert!(r.is_watertight, "{:?}", r);
            prop_assert!(r.signed_volume > 0.0);
        }
    }
}
