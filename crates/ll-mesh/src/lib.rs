//! Mesh builders that turn thickness height fields into closed solids.
//!
//! Phase 0 ships a straightforward flat-sheet builder (full-resolution relief
//! and back faces). Later phases add the generic `Surface` sheet builder,
//! coarse back faces, masks and per-shape generators.

mod flat;

pub use flat::{FlatSheetError, flat_sheet, flat_sheet_triangle_count};
