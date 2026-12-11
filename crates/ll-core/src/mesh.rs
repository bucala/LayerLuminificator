use glam::DVec3;

/// Indexed triangle mesh in flat buffers, ready to hand to WebGL or a file writer.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Mesh {
    /// xyz interleaved, millimetres.
    pub positions: Vec<f32>,
    /// Three indices per triangle, CCW seen from outside.
    pub indices: Vec<u32>,
    /// Per-vertex material thickness in mm (drives the heatmap and backlight shaders).
    pub thickness: Vec<f32>,
}

impl Mesh {
    pub fn with_capacity(vertices: usize, triangles: usize) -> Self {
        Self {
            positions: Vec::with_capacity(vertices * 3),
            indices: Vec::with_capacity(triangles * 3),
            thickness: Vec::with_capacity(vertices),
        }
    }

    pub fn vertex_count(&self) -> usize {
        self.positions.len() / 3
    }

    pub fn triangle_count(&self) -> usize {
        self.indices.len() / 3
    }

    pub fn push_vertex(&mut self, p: [f32; 3], thickness: f32) -> u32 {
        let index = self.vertex_count() as u32;
        self.positions.extend_from_slice(&p);
        self.thickness.push(thickness);
        index
    }

    pub fn push_triangle(&mut self, a: u32, b: u32, c: u32) {
        self.indices.extend_from_slice(&[a, b, c]);
    }

    pub fn vertex(&self, index: u32) -> DVec3 {
        let i = index as usize * 3;
        DVec3::new(
            self.positions[i] as f64,
            self.positions[i + 1] as f64,
            self.positions[i + 2] as f64,
        )
    }

    pub fn triangles(&self) -> impl Iterator<Item = [u32; 3]> + '_ {
        self.indices.chunks_exact(3).map(|t| [t[0], t[1], t[2]])
    }

    /// Axis-aligned bounds, or `None` for an empty mesh.
    pub fn bounds(&self) -> Option<(DVec3, DVec3)> {
        if self.positions.is_empty() {
            return None;
        }
        let mut min = DVec3::splat(f64::INFINITY);
        let mut max = DVec3::splat(f64::NEG_INFINITY);
        for i in 0..self.vertex_count() as u32 {
            let p = self.vertex(i);
            min = min.min(p);
            max = max.max(p);
        }
        Some((min, max))
    }

    /// Signed volume via the divergence theorem; positive for outward-facing closed meshes.
    pub fn signed_volume(&self) -> f64 {
        self.triangles()
            .map(|[a, b, c]| self.vertex(a).dot(self.vertex(b).cross(self.vertex(c))))
            .sum::<f64>()
            / 6.0
    }

    pub fn surface_area(&self) -> f64 {
        self.triangles()
            .map(|[a, b, c]| {
                let (pa, pb, pc) = (self.vertex(a), self.vertex(b), self.vertex(c));
                (pb - pa).cross(pc - pa).length() * 0.5
            })
            .sum()
    }

    /// Translates so the bounding box is centred on X and Y with its lowest point at Z = 0.
    pub fn center_on_bed(&mut self) {
        let Some((min, max)) = self.bounds() else {
            return;
        };
        let shift = [-(min.x + max.x) * 0.5, -(min.y + max.y) * 0.5, -min.z];
        for p in self.positions.chunks_exact_mut(3) {
            for a in 0..3 {
                p[a] = (p[a] as f64 + shift[a]) as f32;
            }
        }
    }

    /// Drops vertices no triangle references and renumbers the indices.
    pub fn compact(&mut self) {
        let mut remap = vec![u32::MAX; self.vertex_count()];
        for &i in &self.indices {
            remap[i as usize] = 0;
        }
        let mut next = 0u32;
        for (old, slot) in remap.iter_mut().enumerate() {
            if *slot == 0 {
                *slot = next;
                if next as usize != old {
                    let (o, n) = (old * 3, next as usize * 3);
                    self.positions.copy_within(o..o + 3, n);
                    self.thickness[next as usize] = self.thickness[old];
                }
                next += 1;
            }
        }
        self.positions.truncate(next as usize * 3);
        self.thickness.truncate(next as usize);
        for i in &mut self.indices {
            *i = remap[*i as usize];
        }
    }

    /// Closed axis-aligned box. Used by tests and as a building block for simple parts.
    pub fn cuboid(min: [f32; 3], max: [f32; 3]) -> Self {
        let mut m = Mesh::with_capacity(8, 12);
        let t = max[2] - min[2];
        for k in 0..8u32 {
            let x = if k & 1 == 0 { min[0] } else { max[0] };
            let y = if k & 2 == 0 { min[1] } else { max[1] };
            let z = if k & 4 == 0 { min[2] } else { max[2] };
            m.push_vertex([x, y, z], t);
        }
        // Vertex k has bits (x, y, z). Faces listed CCW seen from outside.
        const QUADS: [[u32; 4]; 6] = [
            [0, 2, 3, 1], // -z
            [4, 5, 7, 6], // +z
            [0, 1, 5, 4], // -y
            [2, 6, 7, 3], // +y
            [0, 4, 6, 2], // -x
            [1, 3, 7, 5], // +x
        ];
        for [a, b, c, d] in QUADS {
            m.push_triangle(a, b, c);
            m.push_triangle(a, c, d);
        }
        m
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cuboid_volume_and_area() {
        let m = Mesh::cuboid([0.0, 0.0, 0.0], [2.0, 3.0, 4.0]);
        assert_eq!(m.vertex_count(), 8);
        assert_eq!(m.triangle_count(), 12);
        assert!((m.signed_volume() - 24.0).abs() < 1e-9);
        assert!((m.surface_area() - 52.0).abs() < 1e-9);
        let (min, max) = m.bounds().unwrap();
        assert_eq!(min, DVec3::ZERO);
        assert_eq!(max, DVec3::new(2.0, 3.0, 4.0));
    }

    #[test]
    fn compact_drops_unreferenced_vertices() {
        let mut m = Mesh::default();
        for k in 0..5 {
            m.push_vertex([k as f32, 0.0, 0.0], k as f32);
        }
        m.push_triangle(4, 1, 3);
        m.compact();
        assert_eq!(m.vertex_count(), 3);
        assert_eq!(m.indices, vec![2, 0, 1]);
        assert_eq!(m.thickness, vec![1.0, 3.0, 4.0]);
        assert_eq!(m.vertex(2).x, 4.0);
    }
}
