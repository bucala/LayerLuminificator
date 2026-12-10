/// Regular grid of per-node values (thickness in mm, or normalised luminance) at a fixed pitch.
#[derive(Clone, Debug, PartialEq)]
pub struct HeightField {
    pub width: usize,
    pub height: usize,
    /// Distance between neighbouring nodes in mm.
    pub pitch: f64,
    /// Row-major, `data[j * width + i]`.
    pub data: Vec<f32>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HeightFieldError {
    TooSmall { width: usize, height: usize },
    LengthMismatch { expected: usize, actual: usize },
    InvalidPitch,
}

impl std::fmt::Display for HeightFieldError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::TooSmall { width, height } => {
                write!(
                    f,
                    "height field must be at least 2x2 nodes, got {width}x{height}"
                )
            }
            Self::LengthMismatch { expected, actual } => {
                write!(f, "expected {expected} samples, got {actual}")
            }
            Self::InvalidPitch => write!(f, "pitch must be a positive finite number"),
        }
    }
}

impl std::error::Error for HeightFieldError {}

impl HeightField {
    pub fn new(
        width: usize,
        height: usize,
        pitch: f64,
        data: Vec<f32>,
    ) -> Result<Self, HeightFieldError> {
        if width < 2 || height < 2 {
            return Err(HeightFieldError::TooSmall { width, height });
        }
        if !(pitch.is_finite() && pitch > 0.0) {
            return Err(HeightFieldError::InvalidPitch);
        }
        let expected = width * height;
        if data.len() != expected {
            return Err(HeightFieldError::LengthMismatch {
                expected,
                actual: data.len(),
            });
        }
        Ok(Self {
            width,
            height,
            pitch,
            data,
        })
    }

    pub fn from_fn(
        width: usize,
        height: usize,
        pitch: f64,
        mut f: impl FnMut(usize, usize) -> f32,
    ) -> Result<Self, HeightFieldError> {
        let mut data = Vec::with_capacity(width * height);
        for j in 0..height {
            for i in 0..width {
                data.push(f(i, j));
            }
        }
        Self::new(width, height, pitch, data)
    }

    #[inline]
    pub fn get(&self, i: usize, j: usize) -> f32 {
        self.data[j * self.width + i]
    }

    pub fn width_mm(&self) -> f64 {
        (self.width - 1) as f64 * self.pitch
    }

    pub fn height_mm(&self) -> f64 {
        (self.height - 1) as f64 * self.pitch
    }

    /// Maps normalised luminance `v ∈ [0, 1]` to thickness: bright = thin, dark = thick.
    pub fn luminance_to_thickness_linear(&self, t_min: f32, t_max: f32) -> HeightField {
        let data = self
            .data
            .iter()
            .map(|&v| t_max - v.clamp(0.0, 1.0) * (t_max - t_min))
            .collect();
        HeightField { data, ..*self }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_bad_input() {
        assert!(HeightField::new(1, 5, 0.1, vec![0.0; 5]).is_err());
        assert!(HeightField::new(2, 2, 0.0, vec![0.0; 4]).is_err());
        assert!(HeightField::new(2, 2, 0.1, vec![0.0; 3]).is_err());
    }

    #[test]
    fn linear_mapping_inverts_luminance() {
        let hf = HeightField::new(2, 2, 0.2, vec![0.0, 1.0, 0.5, 2.0]).unwrap();
        let t = hf.luminance_to_thickness_linear(0.8, 3.0);
        for (got, want) in t.data.iter().zip([3.0, 0.8, 1.9, 0.8]) {
            assert!((got - want).abs() < 1e-6, "{got} != {want}");
        }
        assert!((t.width_mm() - 0.2).abs() < 1e-12);
    }
}
