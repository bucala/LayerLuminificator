//! Lithophane generators: parameters in, watertight mesh out.
//!
//! Every generator follows the same pipeline: resample and tone the picture
//! onto the image region of the node grid, map grey to thickness, stamp
//! frame/base/hole regions into the relief field, then hand the field to the
//! shared sheet builder with the shape's [`ll_mesh::Surface`].

mod demo;
mod lithophane;
mod outline;

pub use demo::demo_image;
pub use lithophane::{
    Base, Border, Fields, GenerateError, Holes, LithophaneParams, Orientation, Shape, build_mesh,
    grid_size, prepare_fields, prepare_fields_with_alpha,
};
pub use outline::Outline;
