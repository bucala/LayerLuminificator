use std::cell::RefCell;

use ll_image::srgb_to_linear;

use crate::{ChromaError, ChromaLattice, ChromaParams, Filament, PreparedChroma};

const N: usize = 33;

fn absorption(f: &Filament) -> [f64; 3] {
    f.alpha_mm.unwrap_or_else(|| {
        let loss: [f64; 3] = std::array::from_fn(|c| {
            let b = u8::from_str_radix(&f.color[1 + c * 2..3 + c * 2], 16).unwrap();
            1.0 - f64::from(srgb_to_linear(f32::from(b) / 255.0)) + 0.02
        });
        let peak = loss.into_iter().fold(0.0, f64::max);
        loss.map(|v| (100.0_f64.ln() / f.td_mm) * v / peak)
    })
}

/// Absolute linear RGB transmission, one RGB triple per interleaved CMYK sample.
pub fn transmission(p: &ChromaParams, layers: &[u8]) -> Result<Vec<f32>, ChromaError> {
    p.check_optics()?;
    if !layers.len().is_multiple_of(4) {
        return Err(ChromaError(
            "transmission expects interleaved CMYK layer counts",
        ));
    }
    let a = p.filaments.as_array().map(absorption);
    let white = absorption(&p.white).map(|v| v * f64::from(p.white_layers()));
    let mut result = Vec::with_capacity(layers.len() / 4 * 3);
    for t in layers.as_chunks::<4>().0 {
        result.extend((0..3).map(|c| {
            let loss = white[c] + (0..4).map(|i| a[i][c] * f64::from(t[i])).sum::<f64>();
            (-loss * p.layer_height_mm).exp() as f32
        }));
    }
    Ok(result)
}

type Four = [f64; 4];
type Matrix = [Four; 4];

#[derive(Clone, PartialEq)]
struct Profile {
    a: [[f64; 3]; 4],
    limits: Four,
    gcr: f64,
    regularization: f64,
    exposure: f64,
}

struct Face {
    free: usize,
    offset: Four,
    weights: Matrix,
}

struct Solver {
    q: Matrix,
    bounds: Four,
    faces: Vec<Face>,
}

impl Solver {
    fn new(p: &Profile) -> Self {
        let q: Matrix = std::array::from_fn(|i| {
            std::array::from_fn(|j| {
                (0..3).map(|c| p.a[i][c] * p.a[j][c]).sum::<f64>()
                    + if i == j { p.regularization } else { 0.0 }
            })
        });
        let mut faces = Vec::new();
        // Each coordinate is free, at its lower bound, or at its upper bound.
        'faces: for mut state in 0..81 {
            let (mut free, mut upper) = (0, 0);
            for (i, &limit) in p.limits.iter().enumerate() {
                match state % 3 {
                    0 if limit > 0.0 => free |= 1 << i,
                    2 if limit > 0.0 => upper |= 1 << i,
                    0 | 2 => continue 'faces,
                    _ => {}
                }
                state /= 3;
            }
            let fixed = std::array::from_fn(|i| {
                if upper & (1 << i) != 0 {
                    p.limits[i]
                } else {
                    0.0
                }
            });
            let Some(weights) = inverse_on_face(q, free) else {
                // A singular free face either has no stationary solution, or has
                // an equally good optimum on a smaller face along its nullspace.
                continue;
            };
            let rhs: Four = std::array::from_fn(|i| -dot(q[i], fixed));
            let offset = std::array::from_fn(|i| fixed[i] + dot(weights[i], rhs));
            faces.push(Face {
                free,
                offset,
                weights,
            });
        }
        faces.sort_by_key(|f| std::cmp::Reverse(f.free.count_ones()));
        Self {
            q,
            bounds: p.limits,
            faces,
        }
    }

    fn solve(&self, rhs: Four) -> Four {
        let mut best = [0.; 4];
        let mut best_value = f64::INFINITY;
        for f in &self.faces {
            let mut t: Four = std::array::from_fn(|i| f.offset[i] + dot(f.weights[i], rhs));
            if (0..4).any(|i| t[i] < -1e-9 || t[i] > self.bounds[i] + 1e-9) {
                continue;
            }
            for (v, max) in t.iter_mut().zip(self.bounds) {
                *v = v.clamp(0.0, max);
            }
            let qt = self.q.map(|row| dot(row, t));
            if (0..4).all(|i| {
                let grad = qt[i] - rhs[i];
                let tol = 1e-10 * qt[i].abs().max(rhs[i].abs()).max(1e-6);
                self.bounds[i] == 0.0
                    || if f.free & (1 << i) != 0 {
                        grad.abs() <= tol
                    } else if t[i] == 0.0 {
                        grad >= -tol
                    } else {
                        grad <= tol
                    }
            }) {
                return t;
            }
            let value = dot(t, qt) - 2.0 * dot(t, rhs);
            if value < best_value {
                (best, best_value) = (t, value);
            }
        }
        best
    }
}

fn dot(x: Four, y: Four) -> f64 {
    x[0] * y[0] + x[1] * y[1] + x[2] * y[2] + x[3] * y[3]
}

fn inverse_on_face(q: Matrix, free: usize) -> Option<Matrix> {
    let mut m = [[0.0; 8]; 4];
    for i in 0..4 {
        if free & (1 << i) == 0 {
            continue;
        }
        for j in 0..4 {
            if free & (1 << j) != 0 {
                m[i][j] = q[i][j];
            }
        }
        m[i][i + 4] = 1.0;
    }
    for i in 0..4 {
        if free & (1 << i) == 0 {
            continue;
        }
        let pivot = (i..4)
            .filter(|&j| free & (1 << j) != 0)
            .max_by(|&a, &b| m[a][i].abs().total_cmp(&m[b][i].abs()))
            .unwrap();
        if m[pivot][i].abs() <= 1e-12 {
            return None;
        }
        m.swap(i, pivot);
        let d = m[i][i];
        let pivot_row = m[i].map(|v| v / d);
        m[i] = pivot_row;
        for (j, row) in m.iter_mut().enumerate() {
            if j != i && free & (1 << j) != 0 {
                let k = row[i];
                for (cell, pivot_cell) in row.iter_mut().zip(pivot_row) {
                    *cell -= k * pivot_cell;
                }
            }
        }
    }
    Some(m.map(|r| r[4..].try_into().unwrap()))
}

struct Lut {
    profile: Profile,
    entries: Vec<[f32; 4]>,
}

impl Lut {
    fn new(profile: Profile) -> Self {
        let solver = Solver::new(&profile);
        let attenuation: [f64; N] = std::array::from_fn(|i| {
            // Finite proxy for zero light, which no finite stack can attain.
            -(profile.exposure * f64::from(srgb_to_linear(i as f32 / (N - 1) as f32)))
                .max(1e-6)
                .ln()
        });
        let mut entries = Vec::with_capacity(N * N * N);
        for r in attenuation {
            for g in attenuation {
                for b in attenuation {
                    let rhs = std::array::from_fn(|i| {
                        let [ar, ag, ab] = profile.a[i];
                        ar * r + ag * g + ab * b - if i < 3 { profile.gcr * 0.5 } else { 0.0 }
                    });
                    entries.push(solver.solve(rhs).map(|t| t as f32));
                }
            }
        }
        Self { profile, entries }
    }

    fn lookup(&self, rgb: [f32; 3]) -> [f32; 4] {
        let x = rgb.map(|v| v.clamp(0., 1.) * (N - 1) as f32);
        let low = x.map(|v| (v as usize).min(N - 2));
        let frac: [f32; 3] = std::array::from_fn(|i| x[i] - low[i] as f32);
        let mut t = [0.; 4];
        for n in 0..8 {
            let v: [usize; 3] = std::array::from_fn(|i| low[i] + (n >> i & 1));
            let w: f32 = (0..3)
                .map(|i| {
                    if n >> i & 1 == 0 {
                        1. - frac[i]
                    } else {
                        frac[i]
                    }
                })
                .product();
            for (out, layer) in t.iter_mut().zip(self.entries[(v[0] * N + v[1]) * N + v[2]]) {
                *out += w * layer;
            }
        }
        t
    }
}

thread_local! {
    static LUT: RefCell<Option<Lut>> = const { RefCell::new(None) };
}

pub(super) fn solve(prepared: PreparedChroma, p: &ChromaParams) -> ChromaLattice {
    let PreparedChroma { grid, rgb } = prepared;
    let (w, h) = (grid.width, grid.height);
    let profile = Profile {
        a: p.filaments.as_array().map(absorption),
        limits: p.max_mm.as_array().map(|&v| v),
        gcr: p.gcr,
        regularization: p.regularization,
        exposure: p.exposure,
    };
    let max = p.layer_limits();
    let mut layers = vec![0; w * h * 4];
    LUT.with_borrow_mut(|cache| {
        if !cache.as_ref().is_some_and(|old| old.profile == profile) {
            *cache = Some(Lut::new(profile));
        }
        let lut = cache.as_ref().unwrap();
        let mut err = vec![[0.0; 4]; w + 2];
        let mut next = err.clone();
        for y in 0..h {
            let forward = y % 2 == 0;
            for i in 0..w {
                let x = if forward { i } else { w - 1 - i };
                let k = x + 1;
                let (before, after) = if forward {
                    (k - 1, k + 1)
                } else {
                    (k + 1, k - 1)
                };
                let t = lut.lookup(rgb[y * w + x]);
                for c in 0..4 {
                    let v =
                        (t[c] / p.layer_height_mm as f32 + err[k][c]).clamp(0.0, f32::from(max[c]));
                    let q = v.round();
                    layers[c * w * h + y * w + x] = q as u8;
                    if p.dither {
                        let e = (v - q) / 16.;
                        err[after][c] += e * 7.;
                        next[before][c] += e * 3.;
                        next[k][c] += e * 5.;
                        next[after][c] += e;
                    }
                }
            }
            std::mem::swap(&mut err, &mut next);
            next.fill([0.; 4]);
        }
    });
    if p.min_feature_mm > 0.0 {
        let kx = ((p.min_feature_mm / grid.pixel_x) - 1e-10).ceil() as usize;
        let ky = ((p.min_feature_mm / grid.pixel_y) - 1e-10).ceil() as usize;
        for plane in layers.chunks_exact_mut(w * h) {
            super::lattice::clean_plane(plane, w, h, kx.max(1), ky.max(1));
        }
    }
    ChromaLattice { grid, layers }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solves_upper_lower_and_free_coordinates() {
        let solver = Solver::new(&Profile {
            a: [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.], [1., 1., 1.]],
            limits: [0.5, 1., 1., 0.],
            gcr: 0.,
            regularization: 0.25,
            exposure: 1.,
        });
        assert_eq!(solver.solve([3., -1., 0.5, 0.]), [0.5, 0., 0.4, 0.]);
    }

    #[test]
    fn singular_profile_can_choose_only_black_for_neutral_darkening() {
        let profile = Profile {
            a: [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.], [1., 1., 1.]],
            limits: [1.; 4],
            gcr: 0.2,
            regularization: 0.,
            exposure: 1.,
        };
        let lut = Lut::new(profile);
        let t = lut.lookup([0.9; 3]);
        assert_eq!(&t[..3], &[0.; 3]);
        assert!((t[3] - -srgb_to_linear(0.9).ln()).abs() < 0.001);
    }
}
