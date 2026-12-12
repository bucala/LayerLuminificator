use crate::Mesh;
use serde::Serialize;

/// Result of a topological and geometric soundness check.
///
/// A mesh is printable ("watertight") when every edge is shared by exactly two
/// triangles with opposite orientation, no triangle is degenerate or duplicated,
/// and the enclosed volume is positive (normals point outward).
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidationReport {
    /// Vertices referenced by at least one triangle.
    pub vertex_count: usize,
    pub triangle_count: usize,
    pub edge_count: usize,
    pub boundary_edges: usize,
    pub non_manifold_edges: usize,
    /// Edges used twice in the same direction (a flipped neighbour).
    pub inconsistent_edges: usize,
    pub degenerate_triangles: usize,
    pub duplicate_triangles: usize,
    pub invalid_indices: usize,
    pub non_finite_vertices: usize,
    /// Connected components.
    pub shells: usize,
    pub euler_characteristic: i64,
    /// Total genus over all shells; only defined for closed manifold meshes.
    pub genus: Option<i64>,
    pub signed_volume: f64,
    pub is_watertight: bool,
}

const DEGENERATE_AREA_MM2: f64 = 1e-10;

pub fn validate(mesh: &Mesh) -> ValidationReport {
    let vcount = mesh.vertex_count();
    let mut report = ValidationReport {
        triangle_count: mesh.triangle_count(),
        ..Default::default()
    };

    report.invalid_indices = mesh
        .indices
        .iter()
        .filter(|&&i| i as usize >= vcount)
        .count();
    if report.invalid_indices > 0 || vcount >= (1usize << 31) {
        report.invalid_indices = report.invalid_indices.max(1);
        return report;
    }

    let mut referenced = vec![false; vcount];
    let mut uf = UnionFind::new(vcount);
    // Half-edges and triangles are bucketed by their lowest vertex (a counting
    // sort), so grouping is linear time and each bucket is tiny.
    let mut edge_count_per_vertex = vec![0u32; vcount + 1];
    let mut tri_count_per_vertex = vec![0u32; vcount + 1];

    for [a, b, c] in mesh.triangles() {
        for v in [a, b, c] {
            referenced[v as usize] = true;
        }
        uf.union(a, b);
        uf.union(b, c);

        let (pa, pb, pc) = (mesh.vertex(a), mesh.vertex(b), mesh.vertex(c));
        let area = (pb - pa).cross(pc - pa).length() * 0.5;
        if a == b || b == c || a == c || area.is_nan() || area <= DEGENERATE_AREA_MM2 {
            report.degenerate_triangles += 1;
        }
        if a == b || b == c || a == c {
            continue;
        }
        for (p, q) in [(a, b), (b, c), (c, a)] {
            edge_count_per_vertex[p.min(q) as usize] += 1;
        }
        tri_count_per_vertex[a.min(b).min(c) as usize] += 1;
    }

    let edge_start = prefix_sum(&mut edge_count_per_vertex);
    let tri_start = prefix_sum(&mut tri_count_per_vertex);
    // Entry: (other vertex << 1) | direction bit; other < 2^31 was checked above.
    let mut half_edges = vec![0u32; edge_start[vcount] as usize];
    let mut tris = vec![0u64; tri_start[vcount] as usize];
    {
        let mut edge_fill = edge_start.clone();
        let mut tri_fill = tri_start.clone();
        for [a, b, c] in mesh.triangles() {
            if a == b || b == c || a == c {
                continue;
            }
            for (p, q) in [(a, b), (b, c), (c, a)] {
                let (lo, hi, dir) = if p < q { (p, q, 0) } else { (q, p, 1) };
                let slot = &mut edge_fill[lo as usize];
                half_edges[*slot as usize] = (hi << 1) | dir;
                *slot += 1;
            }
            let mut t = [a, b, c];
            t.sort_unstable();
            let slot = &mut tri_fill[t[0] as usize];
            tris[*slot as usize] = ((t[1] as u64) << 32) | t[2] as u64;
            *slot += 1;
        }
    }

    for v in 0..vcount {
        let bucket = &mut half_edges[edge_start[v] as usize..edge_start[v + 1] as usize];
        bucket.sort_unstable();
        let mut i = 0;
        while i < bucket.len() {
            let key = bucket[i] >> 1;
            let (mut fwd, mut bwd) = (0u32, 0u32);
            while i < bucket.len() && bucket[i] >> 1 == key {
                if bucket[i] & 1 == 0 {
                    fwd += 1;
                } else {
                    bwd += 1;
                }
                i += 1;
            }
            report.edge_count += 1;
            match fwd + bwd {
                1 => report.boundary_edges += 1,
                2 if fwd == 1 => {}
                2 => report.inconsistent_edges += 1,
                _ => report.non_manifold_edges += 1,
            }
        }
        let bucket = &mut tris[tri_start[v] as usize..tri_start[v + 1] as usize];
        bucket.sort_unstable();
        report.duplicate_triangles += bucket.windows(2).filter(|w| w[0] == w[1]).count();
    }

    report.vertex_count = referenced.iter().filter(|&&r| r).count();
    report.non_finite_vertices = (0..vcount)
        .filter(|&i| referenced[i] && !mesh.vertex(i as u32).is_finite())
        .count();

    report.shells = (0..vcount as u32)
        .filter(|&v| referenced[v as usize] && uf.find(v) == v)
        .count();
    report.euler_characteristic =
        report.vertex_count as i64 - report.edge_count as i64 + report.triangle_count as i64;
    report.signed_volume = mesh.signed_volume();

    let topologically_clean = report.boundary_edges == 0
        && report.non_manifold_edges == 0
        && report.inconsistent_edges == 0
        && report.duplicate_triangles == 0;
    if topologically_clean {
        let twice_genus = 2 * report.shells as i64 - report.euler_characteristic;
        if twice_genus >= 0 && twice_genus % 2 == 0 {
            report.genus = Some(twice_genus / 2);
        }
    }
    report.is_watertight = report.triangle_count > 0
        && topologically_clean
        && report.degenerate_triangles == 0
        && report.non_finite_vertices == 0
        && report.signed_volume > 0.0;
    report
}

/// Turns per-bucket counts into start offsets (in place) and returns them.
fn prefix_sum(counts: &mut [u32]) -> Vec<u32> {
    let mut acc = 0u32;
    for c in counts.iter_mut() {
        let n = *c;
        *c = acc;
        acc += n;
    }
    counts.to_vec()
}

struct UnionFind {
    parent: Vec<u32>,
}

impl UnionFind {
    fn new(n: usize) -> Self {
        Self {
            parent: (0..n as u32).collect(),
        }
    }

    fn find(&mut self, mut x: u32) -> u32 {
        while self.parent[x as usize] != x {
            let grand = self.parent[self.parent[x as usize] as usize];
            self.parent[x as usize] = grand;
            x = grand;
        }
        x
    }

    fn union(&mut self, a: u32, b: u32) {
        let (ra, rb) = (self.find(a), self.find(b));
        if ra != rb {
            self.parent[ra.max(rb) as usize] = ra.min(rb);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn unit_cube() -> Mesh {
        Mesh::cuboid([0.0; 3], [1.0; 3])
    }

    #[test]
    fn cube_is_watertight() {
        let r = validate(&unit_cube());
        assert!(r.is_watertight, "{r:?}");
        assert_eq!(r.euler_characteristic, 2);
        assert_eq!(r.genus, Some(0));
        assert_eq!(r.shells, 1);
        assert_eq!(r.edge_count, 18);
        assert!((r.signed_volume - 1.0).abs() < 1e-9);
    }

    #[test]
    fn missing_triangle_leaves_boundary() {
        let mut m = unit_cube();
        m.indices.truncate(m.indices.len() - 3);
        let r = validate(&m);
        assert!(!r.is_watertight);
        assert_eq!(r.boundary_edges, 3);
    }

    #[test]
    fn flipped_triangle_is_inconsistent() {
        let mut m = unit_cube();
        m.indices.swap(0, 1);
        let r = validate(&m);
        assert!(!r.is_watertight);
        assert_eq!(r.inconsistent_edges, 3);
    }

    #[test]
    fn inverted_mesh_has_negative_volume() {
        let mut m = unit_cube();
        for t in m.indices.as_chunks_mut::<3>().0 {
            t.swap(1, 2);
        }
        let r = validate(&m);
        assert_eq!(r.inconsistent_edges, 0);
        assert!(r.signed_volume < 0.0);
        assert!(!r.is_watertight);
    }

    #[test]
    fn duplicated_triangle_is_reported() {
        let mut m = unit_cube();
        let first: Vec<u32> = m.indices[0..3].to_vec();
        m.indices.extend(first);
        let r = validate(&m);
        assert_eq!(r.duplicate_triangles, 1);
        assert!(r.non_manifold_edges > 0);
        assert!(!r.is_watertight);
    }

    #[test]
    fn degenerate_and_invalid() {
        let mut m = unit_cube();
        m.push_triangle(0, 0, 1);
        assert_eq!(validate(&m).degenerate_triangles, 1);

        let mut m = unit_cube();
        m.push_triangle(0, 1, 99);
        let r = validate(&m);
        assert_eq!(r.invalid_indices, 1);
        assert!(!r.is_watertight);
    }

    #[test]
    fn two_cubes_are_two_shells() {
        let mut m = unit_cube();
        let other = Mesh::cuboid([2.0; 3], [3.0; 3]);
        let offset = m.vertex_count() as u32;
        m.positions.extend(&other.positions);
        m.thickness.extend(&other.thickness);
        m.indices.extend(other.indices.iter().map(|i| i + offset));
        let r = validate(&m);
        assert!(r.is_watertight);
        assert_eq!(r.shells, 2);
        assert_eq!(r.euler_characteristic, 4);
        assert_eq!(r.genus, Some(0));
    }

    #[test]
    fn empty_mesh_is_not_watertight() {
        assert!(!validate(&Mesh::default()).is_watertight);
    }
}
