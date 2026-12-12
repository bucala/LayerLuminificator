use std::collections::HashMap;

use ll_core::Mesh;
use spade::{ConstrainedDelaunayTriangulation, Point2, Triangulation};

use crate::{ChromaBody, ChromaError, ChromaLattice, ChromaParams, pixel_count};

const AIR: u8 = 5;
const WHITE: u8 = 4;
const MAX_VOXELS: usize = 48_000_000;
const MAX_TRIANGLES: usize = 6_000_000;

pub(super) fn clean_plane(data: &mut [u8], w: usize, h: usize, kx: usize, ky: usize) {
    if kx > w || ky > h {
        data.fill(0);
        return;
    }
    if kx > 1 || ky > 1 {
        // A grayscale opening is equivalent to opening every binary thickness slice.
        let mut tmp = vec![0; data.len()];
        let mut eroded = vec![0; data.len()];
        for y in 0..h {
            for x in 0..=w - kx {
                let i = y * w + x;
                tmp[i] = *data[i..i + kx].iter().min().unwrap();
            }
        }
        for y in 0..=h - ky {
            for x in 0..=w - kx {
                let i = y * w + x;
                eroded[i] = (0..ky).map(|dy| tmp[i + dy * w]).min().unwrap();
            }
        }
        tmp.fill(0);
        for y in 0..=h - ky {
            for x in 0..=w - kx {
                let i = y * w + x;
                for cell in &mut tmp[i..i + kx] {
                    *cell = (*cell).max(eroded[i]);
                }
            }
        }
        data.fill(0);
        for y in 0..=h - ky {
            for x in 0..w {
                let i = y * w + x;
                for dy in 0..ky {
                    data[i + dy * w] = data[i + dy * w].max(tmp[i]);
                }
            }
        }
    }
    loop {
        let mut changed = false;
        for y in 0..h - 1 {
            for x in 0..w - 1 {
                let i = y * w + x;
                for [a, b, c, d] in [[i, i + w + 1, i + 1, i + w], [i + 1, i + w, i, i + w + 1]] {
                    let base = data[c].max(data[d]);
                    if data[a].min(data[b]) > base {
                        let remove = if data[a] < data[b] { a } else { b };
                        data[remove] = base;
                        changed = true;
                    }
                }
            }
        }
        if !changed {
            break;
        }
    }
}

pub(super) fn mesh(
    l: &ChromaLattice,
    p: &ChromaParams,
) -> Result<(Vec<ChromaBody>, u8), ChromaError> {
    let (w, h) = (l.grid.width, l.grid.height);
    let n = pixel_count(w, h)?;
    if l.layers.len() != n * 4 {
        return Err(ChromaError("layer buffer does not match the grid"));
    }
    let white_layers = p.white_layers();
    let dz = (0..n)
        .map(|i| {
            (0..4)
                .map(|c| usize::from(l.layers[c * n + i]))
                .sum::<usize>()
        })
        .max()
        .unwrap()
        + usize::from(white_layers);
    // A sub-resolution frame can collapse to the picture edge in the f32 mesh.
    let extent = (w as f64 * l.grid.pixel_x).max(h as f64 * l.grid.pixel_y);
    let border = if p.border_mm >= 1e-4_f64.max(extent * f64::from(f32::EPSILON)) {
        p.border_mm
    } else {
        0.0
    };
    let b = usize::from(border > 0.0);
    let dims = [w + 2 * b, h + 2 * b, dz];
    let plane = dims[0] * dims[1];
    let voxel_count = plane
        .checked_mul(dz)
        .filter(|&v| v <= MAX_VOXELS)
        .ok_or(ChromaError(
            "too many voxels; increase pixel pitch or reduce layer counts",
        ))?;
    let mut stack = Stack {
        dims,
        data: vec![AIR; voxel_count],
        xs: coordinates(w, l.grid.pixel_x, border),
        ys: coordinates(h, l.grid.pixel_y, border),
        h: p.layer_height_mm,
    };
    let order = p.order.map(|c| c as usize);
    for y in 0..dims[1] {
        for x in 0..dims[0] {
            let i = y * dims[0] + x;
            if x < b || x >= w + b || y < b || y >= h + b {
                for z in 0..dz {
                    stack.data[z * plane + i] = WHITE;
                }
                continue;
            }
            let src = (h - 1 - (y - b)) * w + x - b;
            let mut z = 0;
            for (c, count) in order
                .into_iter()
                .map(|c| (c as u8, l.layers[c * n + src]))
                .chain([(WHITE, white_layers)])
            {
                for _ in 0..count {
                    stack.data[z * plane + i] = c;
                    z += 1;
                }
            }
        }
    }
    let meshers = stack.extract()?;
    let colors = p.filaments.as_array();
    let bodies = meshers
        .into_iter()
        .zip(["cyan", "magenta", "yellow", "black", "white"])
        .zip([colors[0], colors[1], colors[2], colors[3], &p.white])
        .filter_map(|((m, name), f)| {
            (!m.indices.is_empty()).then(|| ChromaBody {
                name,
                color: f.color.clone(),
                mesh: Mesh {
                    positions: m.positions,
                    indices: m.indices,
                    thickness: Vec::new(),
                },
            })
        })
        .collect();
    Ok((bodies, white_layers))
}

fn coordinates(n: usize, pitch: f64, border: f64) -> Vec<f64> {
    let half = n as f64 * pitch * 0.5;
    let mut points = Vec::with_capacity(n + 3);
    if border > 0.0 {
        points.push(-half - border);
    }
    points.extend((0..=n).map(|i| i as f64 * pitch - half));
    if border > 0.0 {
        points.push(half + border);
    }
    points
}

type Coord = [i32; 3];

struct Stack {
    dims: [usize; 3],
    data: Vec<u8>,
    xs: Vec<f64>,
    ys: Vec<f64>,
    h: f64,
}

impl Stack {
    fn get(&self, p: Coord) -> u8 {
        let [x, y, z] = p.map(|v| v as usize);
        let [w, h, d] = self.dims;
        if x < w && y < h && z < d {
            self.data[(z * h + y) * w + x]
        } else {
            AIR
        }
    }

    fn position(&self, p: Coord) -> [f32; 3] {
        let at = |axis: &[f64], t: i32| {
            let i = t as usize / 2;
            if t % 2 == 0 {
                axis[i]
            } else {
                (axis[i] + axis[i + 1]) * 0.5
            }
        };
        [
            at(&self.xs, p[0]) as f32,
            at(&self.ys, p[1]) as f32,
            (f64::from(p[2]) * 0.5 * self.h) as f32,
        ]
    }

    fn extract(&self) -> Result<[MeshBuilder; 5], ChromaError> {
        let mut meshes: [MeshBuilder; 5] = std::array::from_fn(|_| MeshBuilder::default());
        let mut triangle_count = 0;
        let fans = std::array::from_fn::<_, 256, _>(|mask| corner_fans(mask as u8));
        for axis in 0..3 {
            let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
            let (w, h) = (self.dims[u], self.dims[v]);
            let mut pairs = vec![0; w * h];
            for plane in 0..=self.dims[axis] {
                let xyz = |x: usize, y: usize| {
                    let mut p = [0; 3];
                    (p[axis], p[u], p[v]) = (plane as i32, x as i32, y as i32);
                    p
                };
                for y in 0..h {
                    for x in 0..w {
                        let pos = xyz(x, y);
                        let mut neg = pos;
                        neg[axis] -= 1;
                        let (a, b) = (self.get(neg), self.get(pos));
                        pairs[y * w + x] = if a == b { 0 } else { 1 + a * 6 + b };
                    }
                }
                // Group by ordered interface, not just by the body on one side:
                // both materials must get precisely the same interface triangles.
                for y in 0..h {
                    for x in 0..w {
                        let pair = pairs[y * w + x];
                        if pair == 0 {
                            continue;
                        }
                        let mut r = x + 1;
                        while r < w && pairs[y * w + r] == pair {
                            r += 1;
                        }
                        let mut t = y + 1;
                        while t < h && pairs[t * w + x..t * w + r].iter().all(|&s| s == pair) {
                            t += 1;
                        }
                        for row in y..t {
                            pairs[row * w + x..row * w + r].fill(0);
                        }
                        let mut border = Vec::with_capacity(2 * (r - x + t - y));
                        for (a, d) in (x..r)
                            .map(|i| (xyz(i, y), u))
                            .chain((y..t).map(|j| (xyz(r, j), v)))
                            .chain((x + 1..=r).rev().map(|i| (xyz(i, t), u)))
                            .chain((y + 1..=t).rev().map(|j| (xyz(x, j), v)))
                        {
                            border.push((a.map(|i| i * 2), [AIR; 4]));
                            let mut edge = a;
                            if (d == u && a[v] == t as i32) || (d == v && a[u] == x as i32) {
                                edge[d] -= 1;
                            }
                            let labels = self.edge_labels(edge, d);
                            if diagonal(labels, labels[0]) || diagonal(labels, labels[1]) {
                                let mut m = edge.map(|i| i * 2);
                                m[d] += 1;
                                border.push((m, labels));
                            }
                        }
                        let tris = self.triangulate(&border, u, v)?;
                        for (reverse, material) in [(false, (pair - 1) / 6), (true, (pair - 1) % 6)]
                        {
                            if material == AIR {
                                continue;
                            }
                            triangle_count += tris.len();
                            if triangle_count > MAX_TRIANGLES {
                                return Err(ChromaError(
                                    "too many mesh triangles; increase pixel pitch",
                                ));
                            }
                            let mesh = &mut meshes[material as usize];
                            let indices: Vec<_> = border
                                .iter()
                                .map(|&(point, labels)| {
                                    let mut owner = point.map(|q| q / 2);
                                    owner[axis] -= i32::from(!reverse);
                                    owner[u] = owner[u].clamp(x as i32, r as i32 - 1);
                                    owner[v] = owner[v].clamp(y as i32, t as i32 - 1);
                                    let fan = self.fan(point, owner, axis, material, labels, &fans);
                                    mesh.vertex(point, fan, self)
                                })
                                .collect();
                            for &[a, b, c] in &tris {
                                mesh.indices.extend(if reverse {
                                    [indices[a], indices[c], indices[b]]
                                } else {
                                    [indices[a], indices[b], indices[c]]
                                });
                            }
                        }
                    }
                }
            }
        }
        Ok(meshes)
    }

    fn edge_labels(&self, start: Coord, axis: usize) -> [u8; 4] {
        let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
        std::array::from_fn(|i| {
            let mut p = start;
            p[u] -= i32::from(i & 1 == 0);
            p[v] -= i32::from(i & 2 == 0);
            self.get(p)
        })
    }

    fn fan(
        &self,
        point: Coord,
        owner: Coord,
        axis: usize,
        material: u8,
        labels: [u8; 4],
        fans: &[[u8; 24]; 256],
    ) -> u8 {
        let p = point.map(|v| v / 2);
        if let Some(e) = point.iter().position(|s| s % 2 != 0) {
            if !diagonal(labels, material) {
                return 0;
            }
            let (u, v) = ((e + 1) % 3, (e + 2) % 3);
            return 1 + u8::from(owner[u] == p[u]) + 2 * u8::from(owner[v] == p[v]);
        }
        let mask = (0..8).fold(0, |mask, oct| {
            let cell = std::array::from_fn(|a| p[a] - i32::from(oct & (1 << a) == 0));
            mask | (usize::from(self.get(cell) == material) << oct)
        });
        let oct = (0..3).fold(0, |oct, a| oct | (usize::from(owner[a] == p[a]) << a));
        fans[mask][slot(axis, oct)]
    }

    fn triangulate(
        &self,
        border: &[(Coord, [u8; 4])],
        u: usize,
        v: usize,
    ) -> Result<Vec<[usize; 3]>, ChromaError> {
        if border.len() == 4 {
            return Ok(vec![[0, 1, 2], [0, 2, 3]]);
        }
        let points = border
            .iter()
            .map(|(p, _)| {
                let p = self.position(*p);
                Point2::new(f64::from(p[u]), f64::from(p[v]))
            })
            .collect::<Vec<_>>();
        let constraints = (0..points.len())
            .map(|i| [i, (i + 1) % points.len()])
            .collect();
        let cdt =
            ConstrainedDelaunayTriangulation::<Point2<f64>>::bulk_load_cdt(points, constraints)
                .map_err(|_| ChromaError("invalid coplanar region"))?;
        Ok(cdt
            .inner_faces()
            .map(|f| f.vertices().map(|v| v.index()))
            .collect())
    }
}

fn diagonal(labels: [u8; 4], label: u8) -> bool {
    let [a, b, c, d] = labels.map(|v| v == label);
    a == d && b == c && a != b
}

fn slot(axis: usize, oct: usize) -> usize {
    axis * 8 + (oct & !(1 << axis))
}

fn corner_fans(mask: u8) -> [u8; 24] {
    let mut group = std::array::from_fn::<_, 24, _>(|i| i as u8);
    let occupied = |oct| mask & (1u8 << oct) != 0u8;
    for e in 0..3 {
        let (u, v) = ((e + 1) % 3, (e + 2) % 3);
        for side in [0, 1 << e] {
            let mut edges = [(0, 0); 4];
            let mut n = 0;
            for (a, b) in [(u, v), (v, u)] {
                for oct in [side, side | 1 << b] {
                    let other = oct | 1 << a;
                    if occupied(oct) != occupied(other) {
                        edges[n] = (slot(a, oct), if occupied(oct) { oct } else { other });
                        n += 1;
                    }
                }
            }
            for (i, &(a, cell)) in edges[..n].iter().enumerate() {
                for &(b, other) in &edges[i + 1..n] {
                    if n == 2 || cell == other {
                        let (a, b) = (group[a].min(group[b]), group[a].max(group[b]));
                        for g in &mut group {
                            if *g == b {
                                *g = a;
                            }
                        }
                    }
                }
            }
        }
    }
    group
}

#[derive(Default)]
struct MeshBuilder {
    positions: Vec<f32>,
    indices: Vec<u32>,
    vertices: HashMap<(Coord, u8), u32>,
}

impl MeshBuilder {
    fn vertex(&mut self, point: Coord, fan: u8, stack: &Stack) -> u32 {
        *self.vertices.entry((point, fan)).or_insert_with(|| {
            let i = self.positions.len() as u32 / 3;
            self.positions.extend(stack.position(point));
            i
        })
    }
}
