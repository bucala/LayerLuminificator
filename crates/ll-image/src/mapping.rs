use serde::Deserialize;

use crate::adjust::perceptual_to_linear;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MappingMode {
    /// Thickness linear in the perceptual grey value (classic lithophane mapping).
    Linear,
    /// Transmittance proportional to linear luminance via `T(t) = exp(-α t)`.
    BeerLambert,
}

/// Maps perceptual grey values to material thickness. Dark → thick, bright → thin.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThicknessMapping {
    pub mode: MappingMode,
    pub t_min: f64,
    pub t_max: f64,
    /// Transmission distance: thickness at which only 1% of light passes.
    pub td_mm: f64,
}

/// Fraction of light left at the transmission distance.
pub const TD_EPSILON: f64 = 0.01;

impl ThicknessMapping {
    /// Absorption coefficient α in mm⁻¹.
    pub fn alpha(&self) -> f64 {
        (1.0 / TD_EPSILON).ln() / self.td_mm
    }

    pub fn is_valid(&self) -> bool {
        self.t_min.is_finite()
            && self.t_max.is_finite()
            && self.t_min > 0.0
            && self.t_max > self.t_min
            && (self.mode == MappingMode::Linear || (self.td_mm.is_finite() && self.td_mm > 0.0))
    }

    /// Thickness for one perceptual grey value `p ∈ [0, 1]`.
    pub fn thickness(&self, p: f32) -> f32 {
        let p = p.clamp(0.0, 1.0);
        match self.mode {
            MappingMode::Linear => (self.t_max - p as f64 * (self.t_max - self.t_min)) as f32,
            MappingMode::BeerLambert => {
                let a = self.alpha();
                let (t_dark, t_bright) = ((-a * self.t_max).exp(), (-a * self.t_min).exp());
                let target = t_dark + perceptual_to_linear(p) as f64 * (t_bright - t_dark);
                (-target.ln() / a).clamp(self.t_min, self.t_max) as f32
            }
        }
    }

    pub fn map_in_place(&self, values: &mut [f32]) {
        match self.mode {
            MappingMode::Linear => values.iter_mut().for_each(|v| *v = self.thickness(*v)),
            MappingMode::BeerLambert => {
                // Thousands of nodes share each grey level, so a LUT beats exp/ln per node.
                const N: usize = 4096;
                let lut: Vec<f32> = (0..=N)
                    .map(|k| self.thickness(k as f32 / N as f32))
                    .collect();
                for v in values.iter_mut() {
                    let x = v.clamp(0.0, 1.0) * N as f32;
                    let k = (x as usize).min(N - 1);
                    let f = x - k as f32;
                    *v = lut[k] * (1.0 - f) + lut[k + 1] * f;
                }
            }
        }
    }

    /// Fraction of the backlight transmitted through `t` mm (for previews).
    pub fn transmittance(&self, t: f64) -> f64 {
        (-self.alpha() * t).exp()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::color::linear_to_srgb;
    use proptest::prelude::*;

    fn bl() -> ThicknessMapping {
        ThicknessMapping {
            mode: MappingMode::BeerLambert,
            t_min: 0.8,
            t_max: 3.0,
            td_mm: 3.0,
        }
    }

    #[test]
    fn endpoints() {
        for mode in [MappingMode::Linear, MappingMode::BeerLambert] {
            let m = ThicknessMapping { mode, ..bl() };
            assert!((m.thickness(0.0) - 3.0).abs() < 1e-5);
            assert!((m.thickness(1.0) - 0.8).abs() < 1e-5);
        }
    }

    #[test]
    fn beer_lambert_transmittance_is_linear_in_luminance() {
        let m = bl();
        let (lo, hi) = (m.transmittance(3.0), m.transmittance(0.8));
        for k in 0..=10 {
            let lin = k as f32 / 10.0;
            let t = m.thickness(linear_to_srgb(lin));
            let expected = lo + lin as f64 * (hi - lo);
            let got = m.transmittance(t as f64);
            assert!(
                (got - expected).abs() < 1e-4,
                "lin {lin}: {got} vs {expected}"
            );
        }
    }

    #[test]
    fn lut_matches_exact() {
        let m = bl();
        let mut v: Vec<f32> = (0..=1000).map(|k| k as f32 / 1000.0).collect();
        let exact: Vec<f32> = v.iter().map(|&p| m.thickness(p)).collect();
        m.map_in_place(&mut v);
        for (a, b) in v.iter().zip(&exact) {
            assert!((a - b).abs() < 2e-3, "{a} vs {b}");
        }
    }

    proptest! {
        #[test]
        fn monotone_and_bounded(a in 0f32..1.0, b in 0f32..1.0, td in 0.5f64..10.0) {
            let m = ThicknessMapping { td_mm: td, ..bl() };
            let (ta, tb) = (m.thickness(a), m.thickness(b));
            prop_assert!((0.8..=3.0).contains(&ta));
            if a < b { prop_assert!(ta >= tb); }
        }
    }
}
