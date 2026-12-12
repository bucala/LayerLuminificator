//! 3MF (core specification) package writer: one object per part.

use crate::archive::{ZipEntry, write_zip};

mod color;
pub use color::{ColoredThreeMfObject, SlicerVendor, ThreeMfError, write_colored_3mf};

pub struct ThreeMfMeta<'a> {
    pub title: &'a str,
    pub application: &'a str,
}

/// One printable object; positions are in the shared build coordinates.
pub struct ThreeMfObject<'a> {
    pub name: &'a str,
    pub positions: &'a [f32],
    pub indices: &'a [u32],
}

const CONTENT_TYPES: &str = concat!(
    r#"<?xml version="1.0" encoding="UTF-8"?>"#,
    "\n",
    r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">"#,
    r#"<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>"#,
    r#"<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>"#,
    "</Types>\n",
);

const RELS: &str = concat!(
    r#"<?xml version="1.0" encoding="UTF-8"?>"#,
    "\n",
    r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
    r#"<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>"#,
    "</Relationships>\n",
);

pub const MODEL_PATH: &str = "3D/3dmodel.model";

/// Writes a 3MF package holding one mesh object.
///
/// Positions are millimetres, Z-up, with triangles wound counter-clockwise
/// when seen from outside, which is the 3MF convention. Coordinates are
/// rounded to 4 decimals (0.1 µm).
pub fn write_3mf(positions: &[f32], indices: &[u32], meta: &ThreeMfMeta) -> Vec<u8> {
    write_3mf_objects(
        &[ThreeMfObject {
            name: meta.title,
            positions,
            indices,
        }],
        meta,
    )
}

/// Writes a 3MF package with one mesh object and one build item per part, so
/// slicers list the parts separately but keep their arrangement.
pub fn write_3mf_objects(objects: &[ThreeMfObject], meta: &ThreeMfMeta) -> Vec<u8> {
    let model = model_xml(objects, meta);
    write_zip(&[
        ZipEntry {
            name: "[Content_Types].xml",
            data: CONTENT_TYPES.as_bytes(),
        },
        ZipEntry {
            name: "_rels/.rels",
            data: RELS.as_bytes(),
        },
        ZipEntry {
            name: MODEL_PATH,
            data: &model,
        },
    ])
}

fn model_xml(objects: &[ThreeMfObject], meta: &ThreeMfMeta) -> Vec<u8> {
    let vertices: usize = objects.iter().map(|o| o.positions.len() / 3).sum();
    let triangles: usize = objects.iter().map(|o| o.indices.len() / 3).sum();
    let mut out = Vec::with_capacity(512 + vertices * 40 + triangles * 40);
    out.extend_from_slice(
        concat!(
            r#"<?xml version="1.0" encoding="UTF-8"?>"#,
            "\n",
            r#"<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">"#,
            "\n",
        )
        .as_bytes(),
    );
    for (name, value) in [("Title", meta.title), ("Application", meta.application)] {
        write_metadata(&mut out, name, value);
    }
    out.extend_from_slice(b"<resources>\n");
    for (k, o) in objects.iter().enumerate() {
        out.extend_from_slice(b"<object id=\"");
        write_u64(&mut out, k as u64 + 1);
        out.extend_from_slice(b"\" name=\"");
        escape_xml(&mut out, o.name);
        out.extend_from_slice(b"\" type=\"model\">\n<mesh>\n<vertices>\n");
        write_mesh(&mut out, o.positions, o.indices);
        out.extend_from_slice(b"</triangles>\n</mesh>\n</object>\n");
    }
    out.extend_from_slice(b"</resources>\n<build>\n");
    for k in 0..objects.len() {
        out.extend_from_slice(b"<item objectid=\"");
        write_u64(&mut out, k as u64 + 1);
        out.extend_from_slice(b"\"/>\n");
    }
    out.extend_from_slice(b"</build>\n</model>\n");
    out
}

fn write_mesh(out: &mut Vec<u8>, positions: &[f32], indices: &[u32]) {
    write_vertices(out, positions);
    out.extend_from_slice(b"</vertices>\n<triangles>\n");
    write_triangles(out, indices, 0, None);
}

fn write_metadata(out: &mut Vec<u8>, name: &str, value: &str) {
    out.extend_from_slice(b"<metadata name=\"");
    out.extend_from_slice(name.as_bytes());
    out.extend_from_slice(b"\">");
    escape_xml(out, value);
    out.extend_from_slice(b"</metadata>\n");
}

fn write_vertices(out: &mut Vec<u8>, positions: &[f32]) {
    for v in positions.as_chunks::<3>().0 {
        out.extend_from_slice(b"<vertex x=\"");
        write_coord(out, v[0]);
        out.extend_from_slice(b"\" y=\"");
        write_coord(out, v[1]);
        out.extend_from_slice(b"\" z=\"");
        write_coord(out, v[2]);
        out.extend_from_slice(b"\"/>\n");
    }
}

fn write_triangles(out: &mut Vec<u8>, indices: &[u32], offset: u64, material: Option<u64>) {
    for t in indices.as_chunks::<3>().0 {
        out.extend_from_slice(b"<triangle v1=\"");
        write_u64(out, t[0] as u64 + offset);
        out.extend_from_slice(b"\" v2=\"");
        write_u64(out, t[1] as u64 + offset);
        out.extend_from_slice(b"\" v3=\"");
        write_u64(out, t[2] as u64 + offset);
        if let Some(index) = material {
            out.extend_from_slice(b"\" pid=\"1\" p1=\"");
            write_u64(out, index);
        }
        out.extend_from_slice(b"\"/>\n");
    }
}

fn escape_xml(out: &mut Vec<u8>, s: &str) {
    for b in s.bytes() {
        match b {
            b'&' => out.extend_from_slice(b"&amp;"),
            b'<' => out.extend_from_slice(b"&lt;"),
            b'>' => out.extend_from_slice(b"&gt;"),
            b'"' => out.extend_from_slice(b"&quot;"),
            b'\'' => out.extend_from_slice(b"&apos;"),
            // Control characters other than tab/LF/CR are not allowed in XML 1.0.
            0..=0x08 | 0x0B | 0x0C | 0x0E..=0x1F => out.push(b' '),
            _ => out.push(b),
        }
    }
}

const SCALE: f64 = 10_000.0;
const DECIMALS: usize = 4;

/// Fixed-point decimal with up to 4 fractional digits, trailing zeros trimmed,
/// never exponent notation or "-0". Non-finite values are written as 0.
fn write_coord(out: &mut Vec<u8>, x: f32) {
    let scaled = (x as f64 * SCALE).round();
    // `as` saturates, so out-of-range and NaN inputs cannot wrap.
    let n = if scaled.is_finite() { scaled as i64 } else { 0 };
    if n < 0 {
        out.push(b'-');
    }
    let m = n.unsigned_abs();
    write_u64(out, m / SCALE as u64);
    let mut frac = m % SCALE as u64;
    if frac != 0 {
        let mut digits = DECIMALS;
        while frac.is_multiple_of(10) {
            frac /= 10;
            digits -= 1;
        }
        out.push(b'.');
        let mut buf = [b'0'; DECIMALS];
        for slot in buf[..digits].iter_mut().rev() {
            *slot = b'0' + (frac % 10) as u8;
            frac /= 10;
        }
        out.extend_from_slice(&buf[..digits]);
    }
}

fn write_u64(out: &mut Vec<u8>, mut n: u64) {
    let mut buf = [0u8; 20];
    let mut i = buf.len();
    loop {
        i -= 1;
        buf[i] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    out.extend_from_slice(&buf[i..]);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Cursor, Read};

    const META: ThreeMfMeta = ThreeMfMeta {
        title: "Test <\"&'> lithophane",
        application: "LayerLuminificator",
    };

    fn coord(x: f32) -> String {
        let mut v = Vec::new();
        write_coord(&mut v, x);
        String::from_utf8(v).unwrap()
    }

    pub(super) fn unzip(bytes: &[u8]) -> Vec<(String, String)> {
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        (0..archive.len())
            .map(|i| {
                let mut f = archive.by_index(i).unwrap();
                let mut s = String::new();
                f.read_to_string(&mut s).unwrap();
                (f.name().unwrap().to_string(), s)
            })
            .collect()
    }

    pub(super) fn attr(tag: &str, name: &str) -> String {
        let key = format!(" {name}=\"");
        let start = tag.find(&key).unwrap() + key.len();
        let end = start + tag[start..].find('"').unwrap();
        tag[start..end].to_string()
    }

    pub(super) fn parse_model(xml: &str) -> (Vec<f32>, Vec<u32>) {
        let mut pos = Vec::new();
        let mut idx = Vec::new();
        for line in xml.lines() {
            if line.starts_with("<vertex ") {
                for a in ["x", "y", "z"] {
                    pos.push(attr(line, a).parse().unwrap());
                }
            } else if line.starts_with("<triangle ") {
                for a in ["v1", "v2", "v3"] {
                    idx.push(attr(line, a).parse().unwrap());
                }
            }
        }
        (pos, idx)
    }

    /// Grid of `n x n` vertices with a wavy height field, two triangles per cell.
    fn grid(n: u32) -> (Vec<f32>, Vec<u32>) {
        let mut pos = Vec::with_capacity((n * n * 3) as usize);
        for j in 0..n {
            for i in 0..n {
                let (x, y) = (i as f32 * 0.1234567 - 20.0, j as f32 * 0.0987654 - 15.0);
                pos.extend_from_slice(&[x, y, 0.8 + (x * 0.37).sin() * (y * 0.21).cos() * 2.3]);
            }
        }
        let mut idx = Vec::with_capacity(((n - 1) * (n - 1) * 6) as usize);
        for j in 0..n - 1 {
            for i in 0..n - 1 {
                let a = j * n + i;
                idx.extend_from_slice(&[a, a + 1, a + n + 1, a, a + n + 1, a + n]);
            }
        }
        (pos, idx)
    }

    #[test]
    fn coordinate_formatting() {
        assert_eq!(coord(0.0), "0");
        assert_eq!(coord(-0.0), "0");
        assert_eq!(coord(-0.00004), "0");
        assert_eq!(coord(1.0), "1");
        assert_eq!(coord(-2.5), "-2.5");
        assert_eq!(coord(0.0001), "0.0001");
        assert_eq!(coord(-0.05), "-0.05");
        assert_eq!(coord(123.45678), "123.4568");
        assert_eq!(coord(1e-9), "0");
        assert_eq!(coord(1e7), "10000000");
        assert_eq!(coord(f32::NAN), "0");
        assert_eq!(coord(9.99996), "10");
    }

    #[test]
    fn package_structure() {
        let pos = [
            0.0, 0.0, 0.0, 10.0, 0.0, 0.0, 0.0, 10.0, 0.0, 0.0, 0.0, 10.0,
        ];
        let idx = [0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2];
        let bytes = write_3mf(&pos, &idx, &META);
        assert!(bytes.starts_with(b"PK\x03\x04"));
        assert_eq!((bytes.len(), crc32fast::hash(&bytes)), (1091, 0x0435_15dd));
        let entries = unzip(&bytes);
        let names: Vec<&str> = entries.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names, ["[Content_Types].xml", "_rels/.rels", MODEL_PATH]);

        let types = &entries[0].1;
        assert!(types.contains(
            r#"<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>"#
        ));
        assert!(types.contains(r#"<Default Extension="rels""#));
        assert!(entries[1].1.contains(r#"Target="/3D/3dmodel.model""#));
        assert!(
            entries[1]
                .1
                .contains(r#"Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel""#)
        );

        let model = &entries[2].1;
        assert!(model.contains(r#"unit="millimeter""#));
        assert!(model.contains(r#"xml:lang="en-US""#));
        assert!(model.contains(
            r#"<metadata name="Title">Test &lt;&quot;&amp;&apos;&gt; lithophane</metadata>"#
        ));
        assert!(model.contains(r#"<metadata name="Application">LayerLuminificator</metadata>"#));
        assert!(model.contains(
            r#"<object id="1" name="Test &lt;&quot;&amp;&apos;&gt; lithophane" type="model">"#
        ));
        assert!(model.contains(r#"<build>"#) && model.contains(r#"<item objectid="1"/>"#));
        assert!(model.contains(r#"<vertex x="10" y="0" z="0"/>"#));
        assert!(model.contains(r#"<triangle v1="0" v2="2" v3="1"/>"#));
        let (p, i) = parse_model(model);
        assert_eq!(p, pos);
        assert_eq!(i, idx);
    }

    #[test]
    fn values_round_trip() {
        let (pos, idx) = grid(60);
        let entries = unzip(&write_3mf(&pos, &idx, &META));
        let (p, i) = parse_model(&entries[2].1);
        assert_eq!(p.len(), pos.len());
        assert_eq!(i, idx);
        for (a, b) in p.iter().zip(&pos) {
            assert!((a - b).abs() <= 1e-4, "{a} vs {b}");
        }
    }

    #[test]
    fn several_objects_get_their_own_ids_and_build_items() {
        let (pos, idx) = grid(5);
        let moved: Vec<f32> = pos.iter().map(|v| v + 50.0).collect();
        let bytes = write_3mf_objects(
            &[
                ThreeMfObject {
                    name: "panel",
                    positions: &pos,
                    indices: &idx,
                },
                ThreeMfObject {
                    name: "housing",
                    positions: &moved,
                    indices: &idx,
                },
            ],
            &META,
        );
        let model = &unzip(&bytes)[2].1;
        assert!(model.contains(r#"<object id="1" name="panel" type="model">"#));
        assert!(model.contains(r#"<object id="2" name="housing" type="model">"#));
        assert!(
            model.contains(r#"<item objectid="1"/>"#) && model.contains(r#"<item objectid="2"/>"#)
        );
        // Each object indexes its own vertex list from zero.
        let (p, i) = parse_model(model);
        assert_eq!(p.len(), 2 * pos.len());
        assert_eq!(i.len(), 2 * idx.len());
        assert_eq!(&i[idx.len()..], &idx[..]);
    }

    #[test]
    fn empty_mesh_is_still_a_package() {
        let entries = unzip(&write_3mf(&[], &[], &META));
        assert_eq!(entries.len(), 3);
        assert_eq!(parse_model(&entries[2].1), (vec![], vec![]));
    }

    /// `cargo test -p ll-export --release -- --ignored --nocapture perf`
    #[test]
    #[ignore]
    fn perf_900k_triangles() {
        let (pos, idx) = grid(672);
        let t0 = std::time::Instant::now();
        let bytes = write_3mf(&pos, &idx, &META);
        let dt = t0.elapsed();
        let raw = model_xml(
            &[ThreeMfObject {
                name: "perf",
                positions: &pos,
                indices: &idx,
            }],
            &META,
        )
        .len();
        println!(
            "3MF: {} vertices, {} triangles, {:.1} ms, {} bytes ({} bytes uncompressed model)",
            pos.len() / 3,
            idx.len() / 3,
            dt.as_secs_f64() * 1000.0,
            bytes.len(),
            raw
        );
        assert_eq!(unzip(&bytes).len(), 3);
    }
}
