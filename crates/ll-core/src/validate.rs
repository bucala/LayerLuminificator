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
    let mut edges: Vec<u64> = Vec::with_capacity(mesh.indices.len());
    let mut sorted_tris: Vec<[u32; 3]> = Vec::with_capacity(report.triangle_count);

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
            // Pack the undirected edge plus its direction bit into one u64 so a
            // single sort groups both half-edges together.
            let (lo, hi, dir) = if p < q { (p, q, 0) } else { (q, p, 1) };
            edges.push(((lo as u64) << 33) | ((hi as u64) << 1) | dir);
        }
        let mut t = [a, b, c];
        t.sort_unstable();
        sorted_tris.push(t);
    }

    report.vertex_count = referenced.iter().filter(|&&r| r).count();
    report.non_finite_vertices = (0..vcount)
        .filter(|&i| referenced[i] && !mesh.vertex(i as u32).is_finite())
        .count();

    edges.sort_unstable();
    let mut i = 0;
    while i < edges.len() {
        let key = edges[i] >> 1;
        let (mut fwd, mut bwd) = (0u32, 0u32);
        while i < edges.len() && edges[i] >> 1 == key {
            if edges[i] & 1 == 0 {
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

    sorted_tris.sort_unstable();
    report.duplicate_triangles = sorted_tris.windows(2).filter(|w| w[0] == w[1]).count();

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
        for t in m.indices.chunks_exact_mut(3) {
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
