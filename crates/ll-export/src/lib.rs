//! File writers. Pure functions from mesh buffers to bytes.

mod stl;

pub use stl::{STL_HEADER_LEN, binary_stl_size, write_binary_stl};
