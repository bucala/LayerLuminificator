//! Non-rectangular outlines: preset shapes, picture transparency or a
//! brightness threshold, offset by the border, plus the night-light tab.

use ll_image::{LumaImage, distance_to_mask, gaussian_blur, sample_grid, sample_grid_fill};
use serde::Deserialize;

use crate::lithophane::{
    Fields, GenerateError, LithophaneParams, Shape, finish_grey, frame_thickness, grid_size,
    invalid,
};

/// Outline of the printed part. Everything except `Rect` traces a mask of the
/// picture region and offsets it outward by the border width.
#[derive(Clone, Copy, Debug, Default, PartialEq, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Outline {
    #[default]
    Rect,
    /// Ellipse inscribed in the picture area.
    Ellipse,
    /// Heart inscribed in the picture area.
    Heart,
    /// Opaque pixels of the picture (alpha ≥ threshold).
    Alpha {
        threshold: f64,
        #[serde(default = "default_mask_smoothing")]
        smoothing_mm: f64,
    },
    /// Pixels darker (or, with `keep_dark` off, brighter) than a threshold of
    /// the toned picture.
    Luminance {
        threshold: f64,
        keep_dark: bool,
        #[serde(default = "default_mask_smoothing")]
        smoothing_mm: f64,
    },
}

fn default_mask_smoothing() -> f64 {
    0.4
}

/// Picture-region nodes kept clear between the outline and the grid edge.
const EDGE_MARGIN_NODES: usize = 2;
/// The flat band must be wide enough to contain the relief staircase.
pub(crate) const MIN_BORDER_PITCHES: f64 = 3.0;

pub(crate) fn uses_cutout(p: &LithophaneParams) -> bool {
    p.outline != Outline::Rect || matches!(p.shape, Shape::NightLight { .. })
}

pub(crate) fn validate_outline(p: &LithophaneParams) -> Result<(), GenerateError> {
    if matches!(p.shape, Shape::Sphere { .. }) {
        if uses_cutout(p) {
            return Err(invalid("spheres use the full rectangular picture"));
        }
        if p.holes.count > 0 {
            return Err(invalid(
                "spheres have no hanging holes: mount them with a collar",
            ));
        }
        if p.base.height_mm > 0.0 {
            return Err(invalid(
                "spheres stand on their own rim: the stand base is not available",
            ));
        }
    }
    if !uses_cutout(p) {
        return Ok(());
    }
    if matches!(p.shape, Shape::Lampshade { .. }) {
        return Err(invalid("lampshades use the full rectangular picture"));
    }
    if p.holes.count > 0 || p.base.height_mm > 0.0 {
        return Err(invalid(
            "hanging holes and the stand base need the rectangular outline",
        ));
    }
    if let Outline::Alpha {
        threshold,
        smoothing_mm,
    }
    | Outline::Luminance {
        threshold,
        smoothing_mm,
        ..
    } = p.outline
        && !((0.0..=1.0).contains(&threshold) && (0.0..=5.0).contains(&smoothing_mm))
    {
        return Err(invalid(
            "outline threshold must be 0-1 and smoothing 0-5 mm",
        ));
    }
    if let Shape::NightLight {
        tab_width_mm,
        tab_height_mm,
        ..
    } = p.shape
        && !(tab_width_mm >= 0.0 && (0.0..=50.0).contains(&tab_height_mm))
    {
        return Err(invalid("night-light tab size is out of range"));
    }
    Ok(())
}

/// Inside test for a preset in normalised picture coordinates (`x, y ∈ [-1, 1]`,
/// y up).
fn preset_inside(outline: &Outline, x: f64, y: f64) -> bool {
    match outline {
        Outline::Ellipse => x * x + y * y <= 1.0,
        Outline::Heart => {
            // (x² + y² − 1)³ − x²y³ ≤ 0 spans x ∈ ±1.14, y ∈ [−1, 1.24].
            let (hx, hy) = (x * 1.14, -1.0 + (y + 1.0) * 1.12);
            let a = hx * hx + hy * hy - 1.0;
            a * a * a - hx * hx * hy * hy * hy <= 0.0
        }
        _ => true,
    }
}

pub(crate) fn prepare_cutout_fields(
    img: &LumaImage,
    alpha: Option<&LumaImage>,
    p: &LithophaneParams,
) -> Result<Fields, GenerateError> {
    let pitch = p.pitch;
    let nodes = |mm: f64| (mm / pitch).round() as usize;
    let border = p.border.width_mm.max(MIN_BORDER_PITCHES * pitch);
    let (tab_w, tab_h) = match p.shape {
        Shape::NightLight {
            tab_width_mm,
            tab_height_mm,
            ..
        } if tab_height_mm > 0.0 && tab_width_mm > 0.0 => (tab_width_mm, tab_height_mm),
        _ => (0.0, 0.0),
    };
    let tab_rows = nodes(tab_h);
    // The picture keeps the same node count as on a rectangular sheet; the
    // grid grows outward to make room for the margin and a widened border.
    let grow = EDGE_MARGIN_NODES + nodes(border) - nodes(p.border.width_mm);
    let w = grid_size(p.width_mm, pitch) + 2 * grow;
    let h = grid_size(p.height_mm, pitch) + 2 * grow + tab_rows;
    let inset = nodes(border) + EDGE_MARGIN_NODES;
    let (i0, j0) = (inset, inset + tab_rows);
    if w < 2 * inset + 3 || h < j0 + inset + 3 {
        return Err(invalid("border leaves no room for the picture"));
    }
    let (i1, j1) = (w - 1 - inset, h - 1 - inset);
    let (iw, ih) = (i1 - i0 + 1, j1 - j0 + 1);

    let mut grey = sample_grid(img, &p.image, iw, ih);
    finish_grey(&mut grey, iw, ih, p);
    let processed: Vec<u8> = grey.iter().map(|&g| (g * 255.0).round() as u8).collect();

    let picture_mask: Vec<bool> = match p.outline {
        Outline::Rect => vec![true; iw * ih],
        Outline::Ellipse | Outline::Heart => (0..iw * ih)
            .map(|k| {
                let x = (k % iw) as f64 / (iw - 1) as f64 * 2.0 - 1.0;
                let y = (k / iw) as f64 / (ih - 1) as f64 * 2.0 - 1.0;
                preset_inside(&p.outline, x, y)
            })
            .collect(),
        Outline::Alpha {
            threshold,
            smoothing_mm,
        } => {
            let alpha = alpha
                .ok_or_else(|| invalid("this picture has no transparency; pick another outline"))?;
            let mut a = sample_grid_fill(alpha, &p.image, iw, ih, 0.0);
            gaussian_blur(&mut a, iw, ih, smoothing_mm / pitch);
            a.iter().map(|&v| v as f64 >= threshold.max(1e-3)).collect()
        }
        Outline::Luminance {
            threshold,
            keep_dark,
            smoothing_mm,
        } => {
            let mut s = grey.clone();
            gaussian_blur(&mut s, iw, ih, smoothing_mm / pitch);
            s.iter()
                .map(|&v| {
                    if keep_dark {
                        (v as f64) <= threshold
                    } else {
                        (v as f64) >= threshold
                    }
                })
                .collect()
        }
    };
    if !picture_mask.iter().any(|&m| m) {
        return Err(invalid(
            "the outline is empty: adjust the threshold so part of the picture is kept",
        ));
    }

    let mut mask = vec![false; w * h];
    for j in 0..ih {
        for i in 0..iw {
            mask[(j0 + j) * w + i0 + i] = picture_mask[j * iw + i];
        }
    }
    let dist = distance_to_mask(&mask, w, h);
    let mut solid: Vec<f32> = dist
        .iter()
        .map(|&d| (d as f64 * pitch - border) as f32)
        .collect();

    if tab_rows > 0 {
        // Centred tab from just above the grid's bottom edge up into the
        // border band below the panel (half the border, so it never reaches
        // the relief).
        let ci = w / 2;
        let lowest = (0..h)
            .find(|&j| solid[j * w + ci] <= 0.0)
            .ok_or_else(|| invalid("the night-light tab has nothing to attach to"))?;
        let cx = ci as f64 * pitch;
        let half_w = (tab_w * 0.5).min(cx - 1.5 * pitch);
        let y_lo = 1.5 * pitch;
        let y_hi = lowest as f64 * pitch + border * 0.5;
        let (cy, half_h) = ((y_lo + y_hi) * 0.5, (y_hi - y_lo) * 0.5);
        for j in 0..h {
            for i in 0..w {
                let qx = (i as f64 * pitch - cx).abs() - half_w;
                let qy = (j as f64 * pitch - cy).abs() - half_h;
                let outside = qx.max(0.0).hypot(qy.max(0.0));
                let sd = outside + qx.max(qy).min(0.0);
                let k = j * w + i;
                solid[k] = solid[k].min(sd as f32);
            }
        }
    }

    p.mapping.map_in_place(&mut grey);
    let frame = frame_thickness(p);
    let mut top = vec![frame; w * h];
    for j in 0..ih {
        for i in 0..iw {
            if picture_mask[j * iw + i] {
                top[(j0 + j) * w + i0 + i] = grey[j * iw + i];
            }
        }
    }
    Ok(Fields {
        width: w,
        height: h,
        pitch,
        top,
        back_rows: vec![0.0; h],
        holes: Vec::new(),
        processed,
        processed_width: iw,
        processed_height: ih,
        solid: Some(solid),
        edge_thickness: frame,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{build_mesh, demo_image, prepare_fields, prepare_fields_with_alpha};
    use ll_core::validate;

    fn params(extra: &str) -> LithophaneParams {
        let mut v: serde_json::Value = serde_json::from_str(
            r#"{
            "shape": { "kind": "flat" },
            "widthMm": 50, "heightMm": 40, "pitch": 0.25,
            "border": { "widthMm": 2 },
            "mapping": { "mode": "beerLambert", "tMin": 0.8, "tMax": 3.0, "tdMm": 3.0 }
        }"#,
        )
        .unwrap();
        let e: serde_json::Value = serde_json::from_str(extra).unwrap();
        for (k, val) in e.as_object().unwrap() {
            v[k] = val.clone();
        }
        serde_json::from_value(v).unwrap()
    }

    fn check(
        p: &LithophaneParams,
        alpha: Option<&LumaImage>,
    ) -> (Fields, ll_core::ValidationReport) {
        let img = demo_image(400, 320);
        let f = prepare_fields_with_alpha(&img, alpha, p).unwrap();
        let m = build_mesh(&f, p).unwrap();
        let r = validate(&m);
        assert!(r.is_watertight, "{r:?}");
        assert_eq!(r.shells, 1, "{r:?}");
        (f, r)
    }

    #[test]
    fn ellipse_volume_is_between_inscribed_and_box() {
        let p = params(r#"{ "outline": { "kind": "ellipse" } }"#);
        let (_, r) = check(&p, None);
        assert_eq!(r.genus, Some(0));
        // Outline ellipse ≈ picture ellipse grown by the border: semi-axes ~24.5 × 19.5.
        let area = std::f64::consts::PI * 24.5 * 19.5;
        assert!(
            r.signed_volume > area * 0.8 && r.signed_volume < area * 3.0,
            "{}",
            r.signed_volume
        );
    }

    #[test]
    fn heart_and_curved_heart() {
        for shape in [
            r#"{ "kind": "flat" }"#,
            r#"{ "kind": "curved", "arcDeg": 90 }"#,
        ] {
            let p = params(&format!(
                r#"{{ "outline": {{ "kind": "heart" }}, "shape": {shape} }}"#
            ));
            let (_, r) = check(&p, None);
            assert_eq!(r.genus, Some(0));
        }
    }

    #[test]
    fn alpha_outline_follows_transparency() {
        // Opaque disc in a transparent square.
        let n = 200;
        let img = LumaImage::new(n, n, vec![20000; n * n]).unwrap();
        let alpha: Vec<u16> = (0..n * n)
            .map(|k| {
                let (x, y) = ((k % n) as f64 - 100.0, (k / n) as f64 - 100.0);
                if x.hypot(y) < 60.0 { 65535 } else { 0 }
            })
            .collect();
        let alpha = LumaImage::new(n, n, alpha).unwrap();
        let p = params(
            r#"{ "widthMm": 40, "heightMm": 40, "outline": { "kind": "alpha", "threshold": 0.5 } }"#,
        );
        let f = prepare_fields_with_alpha(&img, Some(&alpha), &p).unwrap();
        let m = build_mesh(&f, &p).unwrap();
        let r = validate(&m);
        assert!(r.is_watertight && r.genus == Some(0), "{r:?}");
        let (min, max) = m.bounds().unwrap();
        // Disc spans 60% of the picture (~22 mm) plus 2 mm border on each side.
        let d = max.x - min.x;
        assert!((d - 26.0).abs() < 2.0, "{d}");
        assert!(prepare_fields(&img, &p).is_err(), "needs an alpha channel");
    }

    #[test]
    fn luminance_outline_can_make_holes() {
        // Dark ring on white: keeping dark pixels gives an annulus (genus 1).
        let n = 240;
        let data: Vec<u16> = (0..n * n)
            .map(|k| {
                let d = ((k % n) as f64 - 120.0).hypot((k / n) as f64 - 120.0);
                if (50.0..100.0).contains(&d) { 0 } else { 65535 }
            })
            .collect();
        let img = LumaImage::new(n, n, data).unwrap();
        let p = params(
            r#"{ "widthMm": 50, "heightMm": 50, "outline": { "kind": "luminance", "threshold": 0.5, "keepDark": true } }"#,
        );
        let f = prepare_fields(&img, &p).unwrap();
        let m = build_mesh(&f, &p).unwrap();
        let r = validate(&m);
        assert!(r.is_watertight, "{r:?}");
        assert_eq!(r.genus, Some(1));
    }

    #[test]
    fn luminance_thresholds_over_a_photo_stay_watertight() {
        let img = demo_image(300, 240);
        for keep_dark in [true, false] {
            for step in 1..10 {
                let threshold = step as f64 / 10.0;
                for pitch in [0.2, 0.35] {
                    let mut p = params(&format!(
                        r#"{{ "outline": {{ "kind": "luminance", "threshold": {threshold}, "keepDark": {keep_dark}, "smoothingMm": 0.3 }} }}"#
                    ));
                    p.pitch = pitch;
                    let Ok(f) = prepare_fields(&img, &p) else {
                        continue;
                    };
                    let m = build_mesh(&f, &p).unwrap();
                    let r = validate(&m);
                    assert!(r.is_watertight, "{threshold} {keep_dark} {pitch}: {r:?}");
                }
            }
        }
    }

    #[test]
    fn night_light_has_a_tab_below() {
        for arc in [0.0, 60.0] {
            let p = params(&format!(
                r#"{{ "shape": {{ "kind": "nightLight", "arcDeg": {arc}, "tabWidthMm": 16, "tabHeightMm": 10 }}, "outline": {{ "kind": "ellipse" }} }}"#
            ));
            let (f, r) = check(&p, None);
            assert_eq!(r.genus, Some(0));
            assert_eq!(f.height, 161 + 2 * EDGE_MARGIN_NODES + 40);
            let img = demo_image(400, 320);
            let m = build_mesh(&prepare_fields(&img, &p).unwrap(), &p).unwrap();
            let (min, max) = m.bounds().unwrap();
            // Panel 40 mm plus a tab reaching ~10 mm lower (minus the margins).
            assert!(
                max.z - min.z > 47.0 && max.z - min.z < 50.5,
                "{}",
                max.z - min.z
            );
        }
        // Plain rectangle night light works too.
        let p =
            params(r#"{ "shape": { "kind": "nightLight", "tabWidthMm": 20, "tabHeightMm": 8 } }"#);
        check(&p, None);
    }

    #[test]
    fn rejects_incompatible_options() {
        let img = demo_image(64, 48);
        for extra in [
            r#"{ "outline": { "kind": "heart" }, "holes": { "count": 1 } }"#,
            r#"{ "outline": { "kind": "ellipse" }, "base": { "heightMm": 5 } }"#,
            r#"{ "outline": { "kind": "luminance", "threshold": 0.0, "keepDark": true } }"#,
            r#"{ "outline": { "kind": "heart" }, "shape": { "kind": "lampshade", "topDiameterMm": 60, "bottomDiameterMm": 60 } }"#,
            r#"{ "outline": { "kind": "ellipse" }, "shape": { "kind": "sphere", "diameterMm": 80, "openingDeg": 45 } }"#,
        ] {
            assert!(
                prepare_fields(&img, &params(extra)).is_err(),
                "{extra} should fail"
            );
        }
    }
}
