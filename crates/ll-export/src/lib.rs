//! File writers. Pure functions from mesh buffers to bytes.

mod archive;

pub use archive::{MAX_ENTRY_BYTES, ZipEntry, ZipError, read_zip, write_zip};
mod stl;
mod threemf;

pub use stl::{STL_HEADER_LEN, binary_stl_size, write_binary_stl};
pub use threemf::{
    ColoredThreeMfObject, SlicerVendor, ThreeMfError, ThreeMfMeta, ThreeMfObject, write_3mf,
    write_3mf_objects, write_colored_3mf,
};
