use ll_export::{
    ColoredThreeMfObject, SlicerVendor, ThreeMfMeta, ThreeMfObject, write_colored_3mf,
};
use std::{env, fs, path::PathBuf};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let output = PathBuf::from(
        env::args_os()
            .nth(1)
            .ok_or("expected an output directory")?,
    );
    let meta = ThreeMfMeta {
        title: "Color demo",
        application: "LayerLuminificator",
    };
    let indices = [0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2];
    let cyan = [80., 80., 0., 100., 80., 0., 80., 100., 0., 80., 80., 5.];
    let magenta = [101., 80., 0., 121., 80., 0., 101., 100., 0., 101., 80., 5.];
    let objects = [("cyan", "#00FFFF", &cyan), ("magenta", "#FF00FF", &magenta)].map(
        |(name, color, positions)| ColoredThreeMfObject {
            mesh: ThreeMfObject {
                name,
                positions,
                indices: &indices,
            },
            color,
        },
    );
    fs::create_dir_all(&output)?;
    for (name, vendor) in [
        ("orca", SlicerVendor::Bambu),
        ("prusa", SlicerVendor::Prusa),
    ] {
        fs::write(
            output.join(format!("{name}.3mf")),
            write_colored_3mf(&objects, &meta, vendor, &[])?,
        )?;
    }
    Ok(())
}
