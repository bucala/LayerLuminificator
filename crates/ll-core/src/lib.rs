//! Core geometry types shared by every LayerLuminificator engine crate.
//!
//! Conventions: millimetres, Z-up right-handed world space, triangles wound
//! counter-clockwise when seen from outside the solid.

pub mod heightfield;
pub mod mesh;
pub mod validate;

pub use heightfield::HeightField;
pub use mesh::Mesh;
pub use validate::{ValidationReport, validate};
