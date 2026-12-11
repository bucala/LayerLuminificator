//! Mesh builders that turn thickness height fields into closed solids.
//!
//! [`build_sheet`] is the shared builder for every relief shape: a full
//! resolution relief layer, a coarse constrained-Delaunay back layer, walls
//! that reuse the boundary vertices of both, and optional through-holes. The
//! shape itself comes from a [`Surface`] that maps unrolled sheet coordinates
//! into world space.

mod cutout;
mod sheet;
mod sphere;
mod surface;
mod tube;

pub use cutout::{CutoutInput, build_cutout};
pub use sheet::{
    Hole, HolePatch, MAX_TRIANGLES, SheetError, SheetInput, build_sheet, hole_patch,
    relief_triangle_count,
};
pub use sphere::{SphereInput, SphereRim, SphereSurface, build_sphere, sphere_triangle_count};
pub use surface::{ArcSurface, CHORD_TOLERANCE_MM, FlatSurface, Surface};
pub use tube::{TubeInput, TubeSurface, build_tube};
