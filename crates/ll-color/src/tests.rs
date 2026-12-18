use std::collections::BTreeSet;

use ll_core::validate;

use super::*;

fn params() -> ChromaParams {
    let filament = |name: &str, color: &str, td_mm| Filament {
        name: name.into(),
        color: color.into(),
        td_mm,
        alpha_mm: None,
    };
    ChromaParams {
        width_mm: 100.,
        height_mm: 75.,
        pixel_mm: 0.4,
        layer_height_mm: 0.08,
        image: ImageAdjust::default(),
        filaments: Cmyk {
            c: filament("Cyan PLA", "#00aeef", 3.),
            m: filament("Magenta PLA", "#ec008c", 3.),
            y: filament("Yellow PLA", "#fff200", 4.5),
            k: filament("Black PLA", "#2b2b2b", 0.8),
        },
        white: filament("White PLA", "#f4f1ea", 2.5),
        white_mm: 0.6,
        max_mm: Cmyk {
            c: 0.6,
            m: 0.6,
            y: 0.6,
            k: 0.4,
        },
        gcr: 0.3,
        regularization: 0.01,
        exposure: 0.9,
        dither: true,
        order: [Channel::Y, Channel::M, Channel::C, Channel::K],
        min_feature_mm: 0.4,
        border_mm: 2.,
    }
}

#[test]
fn calibrated_transmission_is_interleaved_and_uses_printed_white_layers() {
    let mut p = params();
    p.white.alpha_mm = Some([0.25, 0.5, 0.75]);
    p.filaments.c.alpha_mm = Some([4., 0., 2.]);
    p.filaments.k.alpha_mm = Some([3., 3., 3.]);
    let t = transmission(&p, &[0, 0, 0, 0, 1, 0, 0, 2]).unwrap();
    let expected = [0.16_f32, 0.32, 0.48, 0.96, 0.8, 1.12];
    for (&actual, exponent) in t.iter().zip(expected) {
        assert!((actual - (-exponent).exp()).abs() < 1e-6);
    }
    assert!(transmission(&p, &[0, 0, 0]).is_err());
}

#[test]
fn picture_rgb_alpha_and_clockwise_rotation() {
    let mut p = params();
    p.width_mm = 10.;
    p.height_mm = 10.;
    p.pixel_mm = 2.;
    let rgba = [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0];
    let initial = prepare_chroma(&rgba, 2, 2, &p).unwrap();
    let rgb = initial.rgb;
    let approx = |pixel: [f32; 3], expected: [f32; 3]| {
        assert!(
            pixel
                .into_iter()
                .zip(expected)
                .all(|(a, b)| (a - b).abs() < 1e-5)
        );
    };
    approx(rgb[0], [1., 0., 0.]);
    approx(rgb[4], [0., 1., 0.]);
    approx(rgb[20], [0., 0., 1.]);
    approx(rgb[24], [1., 1., 1.]);
    p.image.rotate_quarter = 1;
    let rotated = prepare_chroma(&rgba, 2, 2, &p).unwrap();
    approx(rotated.rgb[0], rgb[20]);
    approx(rotated.rgb[4], rgb[0]);
    approx(rotated.rgb[24], rgb[4]);
}

#[test]
fn opening_and_diagonal_cleanup() {
    let mut plane = vec![0; 36];
    for i in [0, 1, 6, 7] {
        plane[i] = 4;
    }
    plane[8] = 5;
    plane[35] = 1;
    lattice::clean_plane(&mut plane, 6, 6, 2, 2);
    assert_eq!(plane.iter().copied().sum::<u8>(), 16);
    let mut diagonal = [3, 1, 0, 4];
    lattice::clean_plane(&mut diagonal, 2, 2, 1, 1);
    assert_eq!(diagonal, [1, 1, 0, 4]);
}

#[test]
fn calibration_stack_preserves_layers_order_and_coincident_interfaces() {
    let p = params();
    let input = vec![2, 2, 2, 2, 3, 3, 3, 3, 1, 1, 1, 1, 0, 0, 0, 0];
    let lattice = explicit_lattice(input.clone(), 2, 2, &p).unwrap();
    let (bodies, white) = mesh_chroma(&lattice, &p).unwrap();
    assert_eq!(lattice.layers, input);
    assert_eq!(white, 8);
    assert_eq!(
        bodies.iter().map(|b| b.name).collect::<Vec<_>>(),
        ["cyan", "magenta", "yellow", "white"]
    );
    let plane = |b: &ChromaBody, z: f32| -> BTreeSet<_> {
        b.mesh
            .triangles()
            .filter_map(|t| {
                let p = t.map(|v| b.mesh.vertex(v).to_array());
                p.iter().all(|v| v[2] == f64::from(z)).then(|| {
                    let mut points = p.map(|v| v.map(f64::to_bits));
                    points.sort_unstable();
                    points
                })
            })
            .collect()
    };
    let cyan_base = plane(&bodies[0], 0.32);
    assert!(!cyan_base.is_empty());
    assert_eq!(cyan_base, plane(&bodies[1], 0.32));
    for b in &bodies {
        assert!(
            validate(&b.mesh).is_watertight,
            "{}: {:?}",
            b.name,
            validate(&b.mesh)
        );
    }
}

#[test]
fn arbitrary_explicit_lattice_is_watertight() {
    let mut p = params();
    let (w, h) = (7, 6);
    let mut state = 0x0123_4567u32;
    for seed in 0..24 {
        let data = (0..w * h * 4)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                (state % 4) as u8
            })
            .collect::<Vec<_>>();
        if seed % 2 == 0 {
            p.border_mm = 0.;
        } else {
            p.border_mm = 0.7;
        }
        let l = explicit_lattice(data, w, h, &p).unwrap();
        let (bodies, _) = mesh_chroma(&l, &p).unwrap();
        for b in bodies {
            let report = validate(&b.mesh);
            assert!(report.is_watertight, "seed {seed}, {}: {report:?}", b.name);
            assert!(
                report.genus.is_some(),
                "seed {seed}, {}: {report:?}",
                b.name
            );
        }
    }
}

#[test]
fn default_picture_solves_and_meshes_end_to_end() {
    let p = params();
    let rgba = (0..16 * 12)
        .flat_map(|i| [17 * (i % 16) as u8, 23 * (i / 16) as u8, 175, 255])
        .collect::<Vec<_>>();
    let picture = prepare_chroma(&rgba, 16, 12, &p).unwrap();
    let lattice = solve_chroma(picture, &p);
    assert_eq!((lattice.grid.width, lattice.grid.height), (250, 187));
    let (planes, remainder) = lattice.layers.as_chunks::<{ 250 * 187 }>();
    assert!(remainder.is_empty());
    assert_eq!(planes.len(), p.layer_limits().len());
    for (plane, max) in planes.iter().zip(p.layer_limits()) {
        assert!(plane.iter().all(|&v| v <= max));
    }
    let (bodies, white) = mesh_chroma(&lattice, &p).unwrap();
    assert_eq!(white, 8);
    assert!(bodies.len() >= 4);
    for b in &bodies {
        let report = validate(&b.mesh);
        assert!(report.is_watertight, "{}: {report:?}", b.name);
    }
}
