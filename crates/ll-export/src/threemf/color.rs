//! Multi-material 3MF with one build item for all bodies.

use std::collections::HashSet;
use std::fmt::{self, Write as _};
use std::io::Write as _;

use super::{
    CONTENT_TYPES, MODEL_PATH, RELS, ThreeMfMeta, ThreeMfObject, escape_xml, write_coord,
    write_metadata, write_triangles, write_vertices,
};
use crate::{ZipEntry, write_zip};

const BAMBU_MODEL: &str = "Metadata/model_settings.config";
const BAMBU_PROJECT: &str = "Metadata/project_settings.config";
const PRUSA_MODEL: &str = "Metadata/Slic3r_PE_model.config";
const PRUSA_PROJECT: &str = "Metadata/Slic3r_PE.config";
const BAMBU_BED_MM: f32 = 256.0;
const HINTS: &str = "Print face-down as exported, with 100% infill and no supports. Match the layer height and filaments used to design the model.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SlicerVendor {
    Generic,
    Bambu,
    Prusa,
}

impl std::str::FromStr for SlicerVendor {
    type Err = ThreeMfError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "generic" => Ok(Self::Generic),
            "bambu" => Ok(Self::Bambu),
            "prusa" => Ok(Self::Prusa),
            _ => Err(ThreeMfError::UnknownVendor(s.into())),
        }
    }
}

pub struct ColoredThreeMfObject<'a> {
    pub mesh: ThreeMfObject<'a>,
    /// An sRGB display color in `#rrggbb` form.
    pub color: &'a str,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ThreeMfError {
    UnknownVendor(String),
    InvalidColor(String),
    InvalidMesh(String),
    EmptyAssembly,
    InvalidAttachment(String),
}

impl fmt::Display for ThreeMfError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnknownVendor(v) => write!(f, "unknown 3MF vendor: {v}"),
            Self::InvalidColor(c) => write!(f, "expected a #rrggbb color, got {c:?}"),
            Self::InvalidMesh(n) => write!(f, "invalid 3MF mesh: {n:?}"),
            Self::EmptyAssembly => f.write_str("a colored 3MF requires at least one body"),
            Self::InvalidAttachment(n) => write!(f, "invalid or duplicate 3MF attachment: {n:?}"),
        }
    }
}

impl std::error::Error for ThreeMfError {}

/// Writes one registered multipart assembly. Body order determines filament
/// slots; even identical display colors may represent different filaments.
pub fn write_colored_3mf(
    objects: &[ColoredThreeMfObject],
    meta: &ThreeMfMeta,
    vendor: SlicerVendor,
    files: &[ZipEntry],
) -> Result<Vec<u8>, ThreeMfError> {
    if objects.is_empty() {
        return Err(ThreeMfError::EmptyAssembly);
    }
    let mut colors = Vec::with_capacity(objects.len());
    for ColoredThreeMfObject { mesh, color } in objects {
        if color.len() != 7
            || !color.starts_with('#')
            || !color.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
        {
            return Err(ThreeMfError::InvalidColor((*color).into()));
        }
        colors.push(color.to_ascii_uppercase());
        if mesh.indices.is_empty()
            || !mesh.positions.len().is_multiple_of(3)
            || !mesh.indices.len().is_multiple_of(3)
            || mesh
                .indices
                .iter()
                .any(|&i| i as usize >= mesh.positions.len() / 3)
        {
            return Err(ThreeMfError::InvalidMesh(mesh.name.into()));
        }
    }

    let mut names: HashSet<_> = [
        "[Content_Types].xml",
        "_rels/.rels",
        MODEL_PATH,
        BAMBU_MODEL,
        BAMBU_PROJECT,
        PRUSA_MODEL,
        PRUSA_PROJECT,
    ]
    .into_iter()
    .map(str::to_ascii_lowercase)
    .collect();
    for file in files {
        if file.name.len() > u16::MAX as usize
            || !file.name.split('/').all(|seg| {
                !seg.is_empty()
                    && !seg.ends_with('.')
                    && !seg.eq_ignore_ascii_case("_rels")
                    && seg
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"-._~".contains(&b))
            })
            || !names.insert(file.name.to_ascii_lowercase())
        {
            return Err(ThreeMfError::InvalidAttachment(file.name.into()));
        }
    }

    let root = if vendor == SlicerVendor::Prusa {
        2
    } else {
        objects.len() + 2
    };
    let generated = match vendor {
        SlicerVendor::Generic => None,
        SlicerVendor::Bambu => Some([
            (
                BAMBU_MODEL,
                "application/xml",
                bambu_model(objects, meta.title, root),
            ),
            (BAMBU_PROJECT, "application/json", bambu_project(&colors)),
        ]),
        SlicerVendor::Prusa => Some([
            (PRUSA_PROJECT, "text/plain", prusa_project(&colors)),
            (
                PRUSA_MODEL,
                "application/xml",
                prusa_model(objects, meta.title, root),
            ),
        ]),
    };
    let mut types = CONTENT_TYPES.strip_suffix("</Types>\n").unwrap().to_owned();
    if let Some(generated) = &generated {
        for (name, content_type, _) in generated {
            add_content_type(&mut types, name, content_type);
        }
    }
    for file in files {
        let extension = file
            .name
            .rsplit_once('.')
            .map(|(_, ext)| ext.to_ascii_lowercase());
        let content_type = match extension.as_deref() {
            Some("md") => "text/markdown",
            Some("txt") => "text/plain",
            Some("json") => "application/json",
            Some("xml") => "application/xml",
            Some("png") => "image/png",
            Some("jpg" | "jpeg") => "image/jpeg",
            Some("webp") => "image/webp",
            _ => "application/octet-stream",
        };
        add_content_type(&mut types, file.name, content_type);
    }
    types.push_str("</Types>\n");

    let model = model_xml(objects, &colors, meta, vendor, root);
    let mut entries = vec![
        ZipEntry {
            name: "[Content_Types].xml",
            data: types.as_bytes(),
        },
        ZipEntry {
            name: "_rels/.rels",
            data: RELS.as_bytes(),
        },
        ZipEntry {
            name: MODEL_PATH,
            data: &model,
        },
    ];
    if let Some(generated) = &generated {
        entries.extend(
            generated
                .iter()
                .map(|(name, _, data)| ZipEntry { name, data }),
        );
    }
    entries.extend(files.iter().map(|file| ZipEntry {
        name: file.name,
        data: file.data,
    }));
    Ok(write_zip(&entries))
}

fn add_content_type(out: &mut String, name: &str, content_type: &str) {
    write!(
        out,
        "<Override PartName=\"/{name}\" ContentType=\"{content_type}\"/>"
    )
    .unwrap();
}

fn model_xml(
    objects: &[ColoredThreeMfObject],
    colors: &[String],
    meta: &ThreeMfMeta,
    vendor: SlicerVendor,
    root: usize,
) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    out.extend_from_slice(br#"<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02""#);
    match vendor {
        SlicerVendor::Bambu => out
            .extend_from_slice(br#" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021""#),
        SlicerVendor::Prusa => {
            out.extend_from_slice(br#" xmlns:slic3rpe="http://schemas.slic3r.org/3mf/2017/06""#)
        }
        SlicerVendor::Generic => {}
    }
    out.extend_from_slice(b">\n");
    write_metadata(&mut out, "Title", meta.title);
    write_metadata(&mut out, "Description", HINTS);
    match vendor {
        SlicerVendor::Bambu => {
            write_metadata(&mut out, "BambuStudio:3mfVersion", "1");
            // Bambu ignores project_settings.config without a recognized Application version.
            write_metadata(&mut out, "Application", "BambuStudio-1.9.0.0");
            write_metadata(&mut out, "Designer", meta.application);
        }
        SlicerVendor::Prusa => {
            write_metadata(&mut out, "slic3rpe:Version3mf", "1");
            write_metadata(&mut out, "Application", meta.application);
        }
        SlicerVendor::Generic => write_metadata(&mut out, "Application", meta.application),
    }
    out.extend_from_slice(b"<resources>\n<basematerials id=\"1\">\n");
    for (o, color) in objects.iter().zip(colors) {
        out.extend_from_slice(b"<base name=\"");
        escape_xml(&mut out, o.mesh.name);
        writeln!(out, "\" displaycolor=\"{color}\"/>").unwrap();
    }
    out.extend_from_slice(b"</basematerials>\n");

    if vendor == SlicerVendor::Prusa {
        // Prusa looks up volumes by inclusive triangle ranges within a single mesh.
        object_start(&mut out, root, meta.title);
        out.extend_from_slice(b" pid=\"1\" pindex=\"0\">\n<mesh>\n<vertices>\n");
        for o in objects {
            write_vertices(&mut out, o.mesh.positions);
        }
        out.extend_from_slice(b"</vertices>\n<triangles>\n");
        let mut offset = 0;
        for (i, o) in objects.iter().enumerate() {
            write_triangles(&mut out, o.mesh.indices, offset, Some(i as u64));
            offset += (o.mesh.positions.len() / 3) as u64;
        }
        out.extend_from_slice(b"</triangles>\n</mesh>\n</object>\n");
    } else {
        for (i, o) in objects.iter().enumerate() {
            object_start(&mut out, i + 2, o.mesh.name);
            writeln!(out, " pid=\"1\" pindex=\"{i}\">\n<mesh>\n<vertices>").unwrap();
            write_vertices(&mut out, o.mesh.positions);
            out.extend_from_slice(b"</vertices>\n<triangles>\n");
            write_triangles(&mut out, o.mesh.indices, 0, None);
            out.extend_from_slice(b"</triangles>\n</mesh>\n</object>\n");
        }
        object_start(&mut out, root, meta.title);
        out.extend_from_slice(b">\n<components>\n");
        for id in 2..root {
            writeln!(out, "<component objectid=\"{id}\"/>").unwrap();
        }
        out.extend_from_slice(b"</components>\n</object>\n");
    }
    write!(out, "</resources>\n<build>\n<item objectid=\"{root}\"").unwrap();
    if vendor == SlicerVendor::Bambu {
        // Native projects aren't automatically arranged; design coordinates may straddle zero.
        let [x, y] = bambu_bed_offset(objects);
        if x != 0.0 || y != 0.0 {
            out.extend_from_slice(b" transform=\"1 0 0 0 1 0 0 0 1 ");
            write_coord(&mut out, x);
            out.push(b' ');
            write_coord(&mut out, y);
            out.extend_from_slice(b" 0\"");
        }
    }
    out.extend_from_slice(b"/>\n</build>\n</model>\n");
    out
}

fn bambu_bed_offset(objects: &[ColoredThreeMfObject]) -> [f32; 2] {
    let mut low = [f32::INFINITY; 2];
    let mut high = [f32::NEG_INFINITY; 2];
    for vertex in objects
        .iter()
        .flat_map(|o| o.mesh.positions.as_chunks::<3>().0.iter())
    {
        for axis in 0..2 {
            low[axis] = low[axis].min(vertex[axis]);
            high[axis] = high[axis].max(vertex[axis]);
        }
    }
    std::array::from_fn(|axis| {
        if low[axis] < 0.0 || high[axis] > BAMBU_BED_MM {
            (BAMBU_BED_MM - low[axis] - high[axis]) * 0.5
        } else {
            0.0
        }
    })
}

fn object_start(out: &mut Vec<u8>, id: usize, name: &str) {
    write!(out, "<object id=\"{id}\" name=\"").unwrap();
    escape_xml(out, name);
    out.extend_from_slice(b"\" type=\"model\"");
}

fn config_field(out: &mut Vec<u8>, kind: Option<&str>, key: &str, value: &str) {
    out.extend_from_slice(b"<metadata");
    if let Some(kind) = kind {
        write!(out, " type=\"{kind}\"").unwrap();
    }
    write!(out, " key=\"{key}\" value=\"").unwrap();
    escape_xml(out, value);
    out.extend_from_slice(b"\"/>\n");
}

fn bambu_model(objects: &[ColoredThreeMfObject], title: &str, root: usize) -> Vec<u8> {
    let mut out = Vec::new();
    writeln!(
        out,
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<config>\n<object id=\"{root}\">"
    )
    .unwrap();
    config_field(&mut out, None, "name", title);
    config_field(&mut out, None, "extruder", "1");
    for (i, o) in objects.iter().enumerate() {
        writeln!(out, "<part id=\"{}\" subtype=\"normal_part\">", i + 2).unwrap();
        config_field(&mut out, None, "name", o.mesh.name);
        config_field(&mut out, None, "extruder", &(i + 1).to_string());
        out.extend_from_slice(b"</part>\n");
    }
    out.extend_from_slice(b"</object>\n<plate>\n");
    config_field(&mut out, None, "plater_id", "1");
    out.extend_from_slice(b"<model_instance>\n");
    config_field(&mut out, None, "object_id", &root.to_string());
    config_field(&mut out, None, "instance_id", "0");
    config_field(&mut out, None, "identify_id", "0");
    out.extend_from_slice(b"</model_instance>\n</plate>\n</config>\n");
    out
}

fn bambu_project(colors: &[String]) -> Vec<u8> {
    let per_slot = |value: &str| vec![value; colors.len()].join("\", \"");
    let slot_indices = (1..=colors.len())
        .map(|i| i.to_string())
        .collect::<Vec<_>>()
        .join("\", \"");
    // The native Bambu loader expects a printer, process, and preset ID per slot.
    format!(
        r#"{{
  "name": "project_settings",
  "from": "project",
  "version": "1.9.0.0",
  "printer_model": "Bambu Lab X1 Carbon",
  "printer_settings_id": "Bambu Lab X1 Carbon 0.4 nozzle",
  "print_settings_id": "0.20mm Standard @BBL X1C",
  "print_compatible_printers": ["Bambu Lab X1 Carbon 0.4 nozzle"],
  "printable_area": ["0x0", "256x0", "256x256", "0x256"],
  "printable_height": "256",
  "nozzle_diameter": ["0.4"],
  "filament_settings_id": ["{}"],
  "filament_diameter": ["{}"],
  "filament_type": ["{}"],
  "filament_is_support": ["{}"],
  "filament_extruder_variant": ["{}"],
  "filament_self_index": ["{slot_indices}"],
  "filament_colour": ["{}"],
  "sparse_infill_density": "100%",
  "sparse_infill_pattern": "alignedrectilinear",
  "enable_support": "0"
}}
"#,
        per_slot("Bambu PLA Basic @BBL X1C"),
        per_slot("1.75"),
        per_slot("PLA"),
        per_slot("0"),
        per_slot("Direct Drive Standard"),
        colors.join("\", \""),
    )
    .into_bytes()
}

fn prusa_model(objects: &[ColoredThreeMfObject], title: &str, root: usize) -> Vec<u8> {
    let mut out = Vec::new();
    writeln!(out, "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<config>\n<object id=\"{root}\" instances_count=\"1\">").unwrap();
    config_field(&mut out, Some("object"), "name", title);
    let mut first = 0;
    for (i, o) in objects.iter().enumerate() {
        let end = first + o.mesh.indices.len() / 3;
        writeln!(out, "<volume firstid=\"{first}\" lastid=\"{}\">", end - 1).unwrap();
        config_field(&mut out, Some("volume"), "name", o.mesh.name);
        config_field(&mut out, Some("volume"), "volume_type", "ModelPart");
        config_field(&mut out, Some("volume"), "extruder", &(i + 1).to_string());
        out.extend_from_slice(b"</volume>\n");
        first = end;
    }
    out.extend_from_slice(b"</object>\n</config>\n");
    out
}

fn prusa_project(colors: &[String]) -> Vec<u8> {
    format!(
        "; LayerLuminificator\nfilament_colour = {}\nfill_density = 100%\nfill_pattern = rectilinear\nsupport_material = 0\n",
        colors.join(";"),
    )
    .into_bytes()
}

#[cfg(test)]
mod tests {
    use super::super::tests::{attr, parse_model, unzip};
    use super::*;

    const META: ThreeMfMeta = ThreeMfMeta {
        title: "Registered <pair>",
        application: "LayerLuminificator",
    };
    const LOWER: &[f32] = &[2., -4., 0., 3., -4., 0., 2., -3., 0., 2., -4., 1.];
    const UPPER: &[f32] = &[2., -4., 1., 3., -4., 1., 2., -3., 1., 2., -4., 2.];
    const FACES: &[u32] = &[0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2];

    fn bodies() -> [ColoredThreeMfObject<'static>; 2] {
        [
            ColoredThreeMfObject {
                mesh: ThreeMfObject {
                    name: "cyan & base",
                    positions: LOWER,
                    indices: FACES,
                },
                color: "#25AAdA",
            },
            ColoredThreeMfObject {
                mesh: ThreeMfObject {
                    name: "white",
                    positions: UPPER,
                    indices: FACES,
                },
                color: "#FFFFFF",
            },
        ]
    }

    fn read(bytes: &[u8]) -> std::collections::BTreeMap<String, String> {
        unzip(bytes).into_iter().collect()
    }

    #[test]
    fn generic_and_bambu_keep_components_at_their_shared_coordinates() {
        for vendor in [SlicerVendor::Generic, SlicerVendor::Bambu] {
            let zip = read(&write_colored_3mf(&bodies(), &META, vendor, &[]).unwrap());
            let model = &zip[MODEL_PATH];
            assert!(model.contains(r##"<base name="cyan &amp; base" displaycolor="#25AADA"/>"##));
            assert!(model.contains(
                r#"<object id="2" name="cyan &amp; base" type="model" pid="1" pindex="0">"#
            ));
            assert!(
                model.contains(r#"<object id="3" name="white" type="model" pid="1" pindex="1">"#)
            );
            assert!(model.contains("<component objectid=\"2\"/>\n<component objectid=\"3\"/>"));
            let item = if vendor == SlicerVendor::Bambu {
                r#"<item objectid="4" transform="1 0 0 0 1 0 0 0 1 0 131.5 0"/>"#
            } else {
                r#"<item objectid="4"/>"#
            };
            assert_eq!(
                model
                    .lines()
                    .filter(|l| l.starts_with("<item "))
                    .collect::<Vec<_>>(),
                [item]
            );
            let model_meshes = model
                .split("<mesh>")
                .skip(1)
                .map(parse_model)
                .collect::<Vec<_>>();
            assert_eq!(
                model_meshes,
                [
                    (LOWER.to_vec(), FACES.to_vec()),
                    (UPPER.to_vec(), FACES.to_vec())
                ]
            );
            if vendor == SlicerVendor::Bambu {
                let config = &zip[BAMBU_MODEL];
                assert!(config.contains(r#"<object id="4">"#));
                assert!(config.contains(r#"<metadata key="object_id" value="4"/>"#));
                for (i, part) in config.split("<part ").skip(1).enumerate() {
                    assert_eq!(attr(&format!("<part {part}"), "id"), (i + 2).to_string());
                    assert!(
                        part.contains(&format!(r#"<metadata key="extruder" value="{}"/>"#, i + 1))
                    );
                }
                assert_eq!(config.matches("<part ").count(), 2);
                assert!(
                    zip[BAMBU_PROJECT].contains(r##""filament_colour": ["#25AADA", "#FFFFFF"]"##)
                );
                assert!(zip[BAMBU_PROJECT].contains(r#""filament_self_index": ["1", "2"]"#));
            } else {
                assert_eq!(zip.len(), 3);
            }
        }
    }

    #[test]
    fn prusa_retains_registered_meshes_as_named_volume_ranges() {
        let zip = read(&write_colored_3mf(&bodies(), &META, SlicerVendor::Prusa, &[]).unwrap());
        let model = &zip[MODEL_PATH];
        assert_eq!(model.matches("<mesh>").count(), 1);
        assert_eq!(model.matches("<item ").count(), 1);
        assert!(model.contains(r#"<item objectid="2"/>"#));
        let (positions, indices) = parse_model(model);
        assert_eq!(positions, [LOWER, UPPER].concat());
        assert_eq!(&indices[..FACES.len()], FACES);
        assert_eq!(
            indices[FACES.len()..],
            FACES.iter().map(|v| v + 4).collect::<Vec<_>>()
        );
        let materials = model
            .lines()
            .filter(|l| l.starts_with("<triangle "))
            .map(|l| attr(l, "p1"))
            .collect::<Vec<_>>();
        assert_eq!(materials, ["0", "0", "0", "0", "1", "1", "1", "1"]);

        let config = &zip[PRUSA_MODEL];
        assert!(config.contains(r#"<object id="2" instances_count="1">"#));
        let volumes = config.split("<volume ").skip(1).collect::<Vec<_>>();
        assert_eq!(volumes.len(), 2);
        assert!(volumes[0].starts_with("firstid=\"0\" lastid=\"3\""));
        assert!(volumes[0].contains(r#"<metadata type="volume" key="extruder" value="1"/>"#));
        assert!(
            volumes[0].contains(r#"<metadata type="volume" key="name" value="cyan &amp; base"/>"#)
        );
        assert!(volumes[1].starts_with("firstid=\"4\" lastid=\"7\""));
        assert!(volumes[1].contains(r#"<metadata type="volume" key="extruder" value="2"/>"#));
        assert!(zip[PRUSA_PROJECT].contains("filament_colour = #25AADA;#FFFFFF\n"));
    }

    #[test]
    fn attachments_keep_their_bytes_and_cannot_shadow_required_parts() {
        let image = [0xFF, 0, 0xD8, 0xDB];
        let files = [
            ZipEntry {
                name: "print-notes.md",
                data: b"print face-down\n",
            },
            ZipEntry {
                name: "project/image.jpg",
                data: &image,
            },
        ];
        let bytes = write_colored_3mf(&bodies(), &META, SlicerVendor::Bambu, &files).unwrap();
        let parts = crate::read_zip(&bytes).unwrap();
        for (entry, file) in parts.iter().rev().take(2).rev().zip(files) {
            assert_eq!(entry.0, file.name);
            assert_eq!(entry.1, file.data);
        }
        let types = std::str::from_utf8(&parts[0].1).unwrap();
        assert!(types.contains(r#"PartName="/print-notes.md" ContentType="text/markdown""#));
        assert!(types.contains(r#"PartName="/project/image.jpg" ContentType="image/jpeg""#));
        assert!(types.contains(
            r#"PartName="/Metadata/project_settings.config" ContentType="application/json""#
        ));
        for name in [
            "3d/3DMODEL.model",
            BAMBU_MODEL,
            "../escape.txt",
            "/absolute.txt",
        ] {
            let result = write_colored_3mf(
                &bodies(),
                &META,
                SlicerVendor::Bambu,
                &[ZipEntry { name, data: b"" }],
            );
            assert_eq!(result, Err(ThreeMfError::InvalidAttachment(name.into())));
        }
    }
}
