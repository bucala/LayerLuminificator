use ll_core::Mesh;
use ll_image::{
    ImageAdjust, LumaImage, ThicknessMapping, gaussian_blur, sample_grid, tone_grid, unsharp_mask,
};
use ll_mesh::{
    ArcSurface, CutoutInput, FlatSurface, Hole, MAX_TRIANGLES, SheetError, SheetInput, SphereInput,
    SphereSurface, TubeInput, TubeSurface, build_cutout, build_sheet, build_sphere, build_tube,
    hole_patch, sphere_triangle_count,
};
use serde::Deserialize;

use crate::outline::{Outline, prepare_cutout_fields, uses_cutout, validate_outline};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Orientation {
    /// Standing in the XZ plane, the recommended print orientation.
    #[default]
    Upright,
    /// Lying on the bed, relief facing up.
    Lying,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Shape {
    Flat {
        #[serde(default)]
        orientation: Orientation,
    },
    /// Cylindrical arc, relief on the convex side. `width_mm` is the arc length.
    Curved { arc_deg: f64 },
    /// Closed cylinder or frustum standing on its bottom edge. Diameters are
    /// of the back surface (the outside when `relief_inside`); `height_mm` is
    /// the vertical height and `width_mm` is ignored (the picture wraps the
    /// whole circumference). The border becomes solid rings at both ends.
    Lampshade {
        top_diameter_mm: f64,
        bottom_diameter_mm: f64,
        #[serde(default = "default_true")]
        relief_inside: bool,
    },
    /// Shield for a plug-in night light: flat (`arc_deg` = 0) or curved panel
    /// with a tab below it that slots into the light.
    NightLight {
        #[serde(default)]
        arc_deg: f64,
        tab_width_mm: f64,
        tab_height_mm: f64,
    },
    /// Moon lamp: a sphere standing opening-down on a flat rim. `diameter_mm`
    /// is the back surface (the outside when `relief_inside`); `opening_deg` is
    /// the polar angle of the opening measured from the bottom pole. The
    /// picture wraps the circumference equirectangularly, its top edge at the
    /// border-wide solid cap around the top pole and its bottom edge a border
    /// width above the rim. `width_mm` and `height_mm` are ignored (see
    /// [`sphere_picture_size`]).
    Sphere {
        diameter_mm: f64,
        opening_deg: f64,
        #[serde(default = "default_true")]
        relief_inside: bool,
        #[serde(default)]
        collar: Collar,
    },
}

fn default_true() -> bool {
    true
}

/// Mounting flange across the sphere opening, its underside flush with the rim.
///
/// The lamp-holder presets size the hole for the threaded sleeve of the
/// holder, so the flange is clamped between the holder and its shade ring
/// (the ring itself is wider than the hole). Sleeve diameters are typical
/// rather than standardised: E14 holders with a shade-ring thread are about
/// 28-29 mm across the thread and E27 holders about 39-40 mm, so the presets
/// use 29 and 40 mm plus [`COLLAR_CLEARANCE_MM`]. Holders vary by maker;
/// `Custom` covers the rest.
#[derive(Clone, Copy, Debug, Default, PartialEq, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Collar {
    /// Open bottom with a flat rim.
    #[default]
    None,
    /// E14 (small Edison screw) holder with shade ring.
    E14,
    /// E27 (Edison screw) holder with shade ring.
    E27,
    /// Sits over a puck light of the given diameter.
    Puck { diameter_mm: f64 },
    /// Exact hole diameter, no clearance added.
    Custom { hole_diameter_mm: f64 },
}

/// Diametral clearance added to the collar presets (mm).
pub const COLLAR_CLEARANCE_MM: f64 = 0.5;
/// Diametral clearance around a puck light (mm).
pub const PUCK_CLEARANCE_MM: f64 = 1.0;
const E14_SLEEVE_MM: f64 = 29.0;
const E27_SLEEVE_MM: f64 = 40.0;
/// Narrowest flange the collar may leave between hole and sphere wall (mm).
pub const MIN_FLANGE_MM: f64 = 3.0;
/// Smallest solid cap and rim band, even with no border (mm of arc).
const MIN_SPHERE_BAND_MM: f64 = 1.0;

impl Collar {
    pub fn hole_diameter_mm(&self) -> Option<f64> {
        match *self {
            Self::None => None,
            Self::E14 => Some(E14_SLEEVE_MM + COLLAR_CLEARANCE_MM),
            Self::E27 => Some(E27_SLEEVE_MM + COLLAR_CLEARANCE_MM),
            Self::Puck { diameter_mm } => Some(diameter_mm + PUCK_CLEARANCE_MM),
            Self::Custom { hole_diameter_mm } => Some(hole_diameter_mm),
        }
    }
}

/// Steepest lampshade wall, from vertical, that still prints without supports.
pub const MAX_LAMPSHADE_TAPER_DEG: f64 = 40.0;

/// Constant-thickness frame around the picture.
#[derive(Clone, Copy, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Border {
    pub width_mm: f64,
    /// Defaults to the maximum relief thickness.
    pub thickness_mm: Option<f64>,
}

/// Hanging holes along the top edge, each with a flat reinforcing pad.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Holes {
    pub count: u8,
    pub diameter_mm: f64,
    /// Distance from the top edge to the hole centre.
    pub offset_mm: f64,
    /// Width of the flat ring around each hole.
    pub pad_mm: f64,
}

impl Default for Holes {
    fn default() -> Self {
        Self {
            count: 0,
            diameter_mm: 4.0,
            offset_mm: 5.0,
            pad_mm: 2.0,
        }
    }
}

/// Foot along the bottom edge so the print stands on its own.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Base {
    pub height_mm: f64,
    /// Extra depth on the viewer side, beyond the frame thickness.
    pub front_mm: f64,
    /// Extra depth behind the back surface.
    pub back_mm: f64,
}

impl Default for Base {
    fn default() -> Self {
        Self {
            height_mm: 0.0,
            front_mm: 3.0,
            back_mm: 3.0,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LithophaneParams {
    pub shape: Shape,
    pub width_mm: f64,
    pub height_mm: f64,
    /// Node spacing in mm (print resolution).
    pub pitch: f64,
    #[serde(default)]
    pub image: ImageAdjust,
    pub mapping: ThicknessMapping,
    #[serde(default)]
    pub border: Border,
    #[serde(default)]
    pub holes: Holes,
    #[serde(default)]
    pub base: Base,
    #[serde(default)]
    pub outline: Outline,
}

#[derive(Clone, Debug, PartialEq)]
pub enum GenerateError {
    InvalidParameter(String),
    Sheet(SheetError),
}

impl std::fmt::Display for GenerateError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidParameter(m) => f.write_str(m),
            Self::Sheet(e) => e.fmt(f),
        }
    }
}

impl std::error::Error for GenerateError {}

impl From<SheetError> for GenerateError {
    fn from(e: SheetError) -> Self {
        Self::Sheet(e)
    }
}

pub(crate) fn invalid(msg: impl Into<String>) -> GenerateError {
    GenerateError::InvalidParameter(msg.into())
}

/// Node count along a length.
pub fn grid_size(length_mm: f64, pitch: f64) -> usize {
    ((length_mm / pitch).round() as usize).max(1) + 1
}

/// Relief field plus everything the sheet builder needs.
#[derive(Clone, Debug, PartialEq)]
pub struct Fields {
    pub width: usize,
    pub height: usize,
    pub pitch: f64,
    pub top: Vec<f32>,
    pub back_rows: Vec<f32>,
    pub holes: Vec<Hole>,
    /// Toned picture (perceptual grey, 0 = black) over the image region,
    /// row 0 = bottom. Drives the editor preview.
    pub processed: Vec<u8>,
    pub processed_width: usize,
    pub processed_height: usize,
    /// Outline field (mm, negative inside) for non-rectangular parts.
    pub solid: Option<Vec<f32>>,
    /// Relief value of the flat band along the outline.
    pub edge_thickness: f32,
}

const MAX_ARC_DEG: f64 = 180.0;
const BACK_CELL_MM: f64 = 5.0;

fn validate(p: &LithophaneParams) -> Result<(), GenerateError> {
    let finite_pos = |v: f64| v.is_finite() && v > 0.0;
    if !(finite_pos(p.width_mm) && finite_pos(p.height_mm)) {
        return Err(invalid("width and height must be positive"));
    }
    if !(p.pitch.is_finite() && (0.05..=2.0).contains(&p.pitch)) {
        return Err(invalid("pitch must be between 0.05 and 2 mm"));
    }
    if !p.mapping.is_valid() {
        return Err(invalid("thickness range must satisfy 0 < min < max"));
    }
    if p.border.width_mm < 0.0 || p.base.height_mm < 0.0 {
        return Err(invalid("border and base sizes cannot be negative"));
    }
    if p.base.front_mm < 0.0 || p.base.back_mm < 0.0 {
        return Err(invalid("base depth cannot be negative"));
    }
    if let Some(t) = p.border.thickness_mm
        && !finite_pos(t)
    {
        return Err(invalid("border thickness must be positive"));
    }
    if p.holes.count > 2 {
        return Err(invalid("at most two hanging holes are supported"));
    }
    if p.holes.count > 0 && !(finite_pos(p.holes.diameter_mm) && p.holes.pad_mm >= 0.0) {
        return Err(invalid("hole diameter must be positive"));
    }
    if let Shape::Curved { arc_deg } | Shape::NightLight { arc_deg, .. } = p.shape
        && !(arc_deg.is_finite()
            && ((5.0..=MAX_ARC_DEG).contains(&arc_deg)
                || (arc_deg == 0.0 && matches!(p.shape, Shape::NightLight { .. }))))
    {
        return Err(invalid(format!(
            "arc angle must be between 5 and {MAX_ARC_DEG} degrees"
        )));
    }
    if let Shape::Lampshade {
        top_diameter_mm: dt,
        bottom_diameter_mm: db,
        ..
    } = p.shape
    {
        if !((20.0..=500.0).contains(&dt) && (20.0..=500.0).contains(&db)) {
            return Err(invalid("lampshade diameters must be between 20 and 500 mm"));
        }
        let taper = ((dt - db).abs() * 0.5).atan2(p.height_mm).to_degrees();
        if taper > MAX_LAMPSHADE_TAPER_DEG {
            return Err(invalid(format!(
                "lampshade taper is {taper:.0}°, at most {MAX_LAMPSHADE_TAPER_DEG:.0}° prints without supports"
            )));
        }
        if 2.0 * p.border.width_mm >= p.height_mm {
            return Err(invalid("rings leave no room for the picture"));
        }
    }
    validate_outline(p)?;
    if let Some(surface) = sphere_surface(p) {
        validate_sphere(p, &surface)?;
    }
    Ok(())
}

fn validate_sphere(p: &LithophaneParams, surface: &SphereSurface) -> Result<(), GenerateError> {
    let Shape::Sphere {
        diameter_mm,
        opening_deg,
        collar,
        ..
    } = p.shape
    else {
        return Ok(());
    };
    if !(30.0..=300.0).contains(&diameter_mm) {
        return Err(invalid("sphere diameter must be between 30 and 300 mm"));
    }
    if !(10.0..=90.0).contains(&opening_deg) {
        return Err(invalid(
            "sphere opening angle must be between 10 and 90 degrees",
        ));
    }
    if let Collar::Puck { diameter_mm: d }
    | Collar::Custom {
        hole_diameter_mm: d,
    } = collar
        && !(d.is_finite() && d > 0.0)
    {
        return Err(invalid("collar diameter must be positive"));
    }
    if surface.frame >= surface.radius * 0.25 {
        return Err(invalid("border thickness is too large for this sphere"));
    }
    let rim = surface.rim();
    let opening_mm = 2.0 * rim.inner_radius;
    match surface.hole_radius {
        Some(rh) if rim.inner_radius < rh + MIN_FLANGE_MM => {
            return Err(invalid(format!(
                "the opening is {opening_mm:.1} mm across inside, too small for a {:.1} mm collar hole with a {MIN_FLANGE_MM} mm flange: increase the opening angle or the diameter",
                2.0 * rh
            )));
        }
        None if rim.inner_radius < 1.0 || rim.outer_radius - rim.inner_radius < 1.0 => {
            return Err(invalid(
                "the opening is too small for the wall thickness: increase the opening angle or use a collar",
            ));
        }
        _ => {}
    }
    let (cap, band) = sphere_bands(p);
    if surface.arc_length() - cap - band < 5.0 * p.pitch.max(1.0) {
        return Err(invalid("border leaves no room for the picture"));
    }
    let triangles = sphere_triangle_count(surface, p.pitch, BACK_CELL_MM)?;
    if triangles > MAX_TRIANGLES {
        return Err(invalid(format!(
            "pitch {} mm is too fine for this sphere: about {:.0} million triangles, the limit is {:.0} million",
            p.pitch,
            triangles as f64 / 1e6,
            MAX_TRIANGLES as f64 / 1e6
        )));
    }
    Ok(())
}

fn sphere_surface(p: &LithophaneParams) -> Option<SphereSurface> {
    match p.shape {
        Shape::Sphere {
            diameter_mm,
            opening_deg,
            relief_inside,
            collar,
        } => Some(SphereSurface {
            radius: diameter_mm * 0.5,
            opening: opening_deg.to_radians(),
            relief_inside,
            frame: frame_thickness(p) as f64,
            hole_radius: collar.hole_diameter_mm().map(|d| d * 0.5),
        }),
        _ => None,
    }
}

/// Arc lengths of the solid top cap and of the solid band above the rim.
fn sphere_bands(p: &LithophaneParams) -> (f64, f64) {
    let band = p.border.width_mm.max(MIN_SPHERE_BAND_MM);
    (band, band)
}

/// Picture size on a sphere in mm, `[circumference, arc length]`: the
/// equator of the back surface and the arc from the top cap down to the rim
/// band, `π·D` and `D/2 · (π − opening) − 2 · max(border, 1)`.
pub fn sphere_picture_size(p: &LithophaneParams) -> Option<[f64; 2]> {
    let surface = sphere_surface(p)?;
    let (cap, band) = sphere_bands(p);
    Some([
        std::f64::consts::TAU * surface.radius,
        surface.arc_length() - cap - band,
    ])
}

/// Nodes around a sphere's picture grid: the back equator at the pitch.
fn sphere_columns(surface: &SphereSurface, pitch: f64) -> usize {
    ((std::f64::consts::TAU * surface.radius / pitch).round() as usize).max(24)
}

/// Samples the picture on a regular `columns × rows` grid over the
/// equirectangular picture region (row 0 = bottom, column 0 at the seam);
/// [`build_mesh`] interpolates it at every sphere node.
fn prepare_sphere_fields(
    img: &LumaImage,
    p: &LithophaneParams,
    surface: &SphereSurface,
) -> Result<Fields, GenerateError> {
    let [_, arc] = sphere_picture_size(p).expect("sphere shape");
    let h = grid_size(arc, p.pitch);
    let w = sphere_columns(surface, p.pitch);
    // One extra column so the picture's left and right edges meet at the seam.
    let wide = sample_grid(img, &p.image, w + 1, h);
    let mut grey: Vec<f32> = wide
        .chunks_exact(w + 1)
        .flat_map(|row| row[..w].iter().copied())
        .collect();
    finish_grey(&mut grey, w, h, p);
    let processed: Vec<u8> = grey.iter().map(|&g| (g * 255.0).round() as u8).collect();
    p.mapping.map_in_place(&mut grey);
    let frame = frame_thickness(p);
    Ok(Fields {
        width: w,
        height: h,
        pitch: arc / (h - 1) as f64,
        top: grey,
        back_rows: vec![0.0; h],
        holes: Vec::new(),
        processed,
        processed_width: w,
        processed_height: h,
        solid: None,
        edge_thickness: frame,
    })
}

fn build_sphere_mesh(
    fields: &Fields,
    p: &LithophaneParams,
    surface: &SphereSurface,
) -> Result<Mesh, GenerateError> {
    let (cap, band) = sphere_bands(p);
    let arc = surface.arc_length() - cap - band;
    let (w, h, grid) = (fields.width, fields.height, &fields.top);
    if w < 2 || h < 2 || grid.len() != w * h {
        return Err(SheetError::LengthMismatch {
            what: "sphere picture",
            expected: w * h,
            actual: grid.len(),
        }
        .into());
    }
    // Builder u = 0 is the seam (back) and increases left to right seen from
    // outside, matching picture x, so no mirroring is needed for either side.
    let thickness = |u: f64, s: f64| -> f32 {
        let v = ((s - cap) / arc).clamp(0.0, 1.0);
        let y = (1.0 - v) * (h - 1) as f64;
        let x = u.rem_euclid(1.0) * w as f64;
        let (j0, i0) = (y.floor() as usize, x.floor() as usize);
        let (j0, i0) = (j0.min(h - 2), i0.min(w - 1));
        let (fy, fx) = ((y - j0 as f64) as f32, (x - i0 as f64) as f32);
        let i1 = (i0 + 1) % w;
        let at = |i: usize, j: usize| grid[j * w + i];
        let lo = at(i0, j0) + (at(i1, j0) - at(i0, j0)) * fx;
        let hi = at(i0, j0 + 1) + (at(i1, j0 + 1) - at(i0, j0 + 1)) * fx;
        lo + (hi - lo) * fy
    };
    let mut mesh = build_sphere(
        &SphereInput {
            pitch: p.pitch,
            cap_mm: cap,
            band_mm: band,
            thickness: &thickness,
            back_cell_mm: BACK_CELL_MM,
        },
        surface,
    )?;
    mesh.center_on_bed();
    Ok(mesh)
}

fn tube_surface(p: &LithophaneParams) -> Option<TubeSurface> {
    match p.shape {
        Shape::Lampshade {
            top_diameter_mm,
            bottom_diameter_mm,
            relief_inside,
        } => Some(TubeSurface {
            r_bottom: bottom_diameter_mm * 0.5,
            r_top: top_diameter_mm * 0.5,
            height: p.height_mm,
            relief_inside,
        }),
        _ => None,
    }
}

/// Nodes around a lampshade: the mean circumference at the requested pitch.
pub fn lampshade_columns(surface: &TubeSurface, pitch: f64) -> usize {
    let mean = std::f64::consts::PI * (surface.r_bottom + surface.r_top);
    ((mean / pitch).round() as usize).max(24)
}

fn prepare_tube_fields(
    img: &LumaImage,
    p: &LithophaneParams,
    surface: &TubeSurface,
) -> Result<Fields, GenerateError> {
    let slant = surface.slant_length();
    let h = grid_size(slant, p.pitch);
    let pitch = slant / (h - 1) as f64;
    let w = lampshade_columns(surface, p.pitch);
    let ring = (p.border.width_mm / pitch).round() as usize;
    let (j0, j1) = (ring, h - 1 - ring);
    if j1 < j0 + 1 {
        return Err(invalid("rings leave no room for the picture"));
    }
    let ih = j1 - j0 + 1;
    // Sample one extra column so the picture's left and right edges meet at the seam.
    let wide = sample_grid(img, &p.image, w + 1, ih);
    let mut grey: Vec<f32> = wide
        .chunks_exact(w + 1)
        .flat_map(|row| row[..w].iter().copied())
        .collect();
    finish_grey(&mut grey, w, ih, p);
    let processed: Vec<u8> = grey.iter().map(|&g| (g * 255.0).round() as u8).collect();
    p.mapping.map_in_place(&mut grey);
    if surface.min_radius(p.mapping.t_max.max(frame_thickness(p) as f64)) < 2.0 {
        return Err(invalid("lampshade is too narrow for its thickness"));
    }

    let frame = frame_thickness(p);
    let mut top = vec![frame; w * h];
    for j in 0..ih {
        let row = &mut top[(j0 + j) * w..(j0 + j + 1) * w];
        row.copy_from_slice(&grey[j * w..(j + 1) * w]);
        // Seen through the outer skin, the inside relief would read mirrored.
        if surface.relief_inside {
            row.reverse();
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
        processed_width: w,
        processed_height: ih,
        solid: None,
        edge_thickness: frame,
    })
}

/// Tone, sharpening and smoothing on the sampled grid (perceptual grey).
pub(crate) fn finish_grey(grey: &mut [f32], w: usize, h: usize, p: &LithophaneParams) {
    tone_grid(grey, &p.image);
    unsharp_mask(
        grey,
        w,
        h,
        p.image.sharpen_radius_mm / p.pitch,
        p.image.sharpen_amount,
    );
    gaussian_blur(grey, w, h, p.image.smoothing_mm / p.pitch);
}

pub(crate) fn frame_thickness(p: &LithophaneParams) -> f32 {
    p.border.thickness_mm.unwrap_or(p.mapping.t_max) as f32
}

/// Builds the relief field. Separate from [`build_mesh`] so callers can time
/// (and later cache) the image stage on its own.
pub fn prepare_fields(img: &LumaImage, p: &LithophaneParams) -> Result<Fields, GenerateError> {
    prepare_fields_with_alpha(img, None, p)
}

/// [`prepare_fields`] with the picture's alpha channel (`a · 65535`, same size
/// as `img`), needed by the transparency outline.
pub fn prepare_fields_with_alpha(
    img: &LumaImage,
    alpha: Option<&LumaImage>,
    p: &LithophaneParams,
) -> Result<Fields, GenerateError> {
    validate(p)?;
    if let Some(surface) = tube_surface(p) {
        return prepare_tube_fields(img, p, &surface);
    }
    if let Some(surface) = sphere_surface(p) {
        return prepare_sphere_fields(img, p, &surface);
    }
    if uses_cutout(p) {
        return prepare_cutout_fields(img, alpha, p);
    }
    let (w, h) = (
        grid_size(p.width_mm, p.pitch),
        grid_size(p.height_mm, p.pitch),
    );
    let nodes = |mm: f64| (mm / p.pitch).round() as usize;
    let border = nodes(p.border.width_mm);
    let base_rows = if p.base.height_mm > 0.0 {
        nodes(p.base.height_mm).max(1)
    } else {
        0
    };
    let (i0, i1) = (border, w.saturating_sub(1 + border));
    let (j0, j1) = (border.max(base_rows), h.saturating_sub(1 + border));
    if i1 < i0 + 1 || j1 < j0 + 1 {
        return Err(invalid("border or base leaves no room for the picture"));
    }
    let (iw, ih) = (i1 - i0 + 1, j1 - j0 + 1);

    let mut grey = sample_grid(img, &p.image, iw, ih);
    finish_grey(&mut grey, iw, ih, p);
    let processed: Vec<u8> = grey.iter().map(|&g| (g * 255.0).round() as u8).collect();
    p.mapping.map_in_place(&mut grey);

    let frame = frame_thickness(p);
    let mut top = vec![frame; w * h];
    for j in 0..ih {
        let row = (j0 + j) * w + i0;
        top[row..row + iw].copy_from_slice(&grey[j * iw..(j + 1) * iw]);
    }
    let mut back_rows = vec![0f32; h];
    let base_top = frame + p.base.front_mm as f32;
    for j in 0..base_rows.min(h) {
        top[j * w..(j + 1) * w].fill(base_top);
        back_rows[j] = -(p.base.back_mm as f32);
    }

    let holes = hanging_holes(p, w, h);
    for (k, hole) in holes.iter().enumerate() {
        let patch = hole_patch(hole, p.pitch, w, h)
            .ok_or_else(|| invalid(format!("hole {} does not fit inside the sheet", k + 1)))?;
        if patch.j0 < base_rows {
            return Err(invalid("hanging holes overlap the base"));
        }
        let [cx, cy] = hole.center;
        let pad = hole.radius + p.holes.pad_mm;
        for j in 0..h {
            for i in 0..w {
                let (dx, dy) = (i as f64 * p.pitch - cx, j as f64 * p.pitch - cy);
                if patch.contains_node(i, j) || dx * dx + dy * dy <= pad * pad {
                    top[j * w + i] = frame;
                }
            }
        }
    }

    Ok(Fields {
        width: w,
        height: h,
        pitch: p.pitch,
        top,
        back_rows,
        holes,
        processed,
        processed_width: iw,
        processed_height: ih,
        solid: None,
        edge_thickness: frame,
    })
}

fn hanging_holes(p: &LithophaneParams, w: usize, h: usize) -> Vec<Hole> {
    let (width, height) = ((w - 1) as f64 * p.pitch, (h - 1) as f64 * p.pitch);
    let radius = p.holes.diameter_mm * 0.5;
    let y = height - p.holes.offset_mm;
    let xs: &[f64] = match p.holes.count {
        1 => &[0.5],
        2 => &[0.2, 0.8],
        _ => &[],
    };
    xs.iter()
        .map(|&fx| Hole {
            center: [width * fx, y],
            radius,
        })
        .collect()
}

/// Meshes prepared fields with the shape's surface and centres the result on
/// the bed (XY centred, lowest point at Z = 0).
pub fn build_mesh(fields: &Fields, p: &LithophaneParams) -> Result<Mesh, GenerateError> {
    if let Some(surface) = sphere_surface(p) {
        return build_sphere_mesh(fields, p, &surface);
    }
    let input = SheetInput {
        width: fields.width,
        height: fields.height,
        pitch: fields.pitch,
        top: &fields.top,
        back_rows: &fields.back_rows,
        holes: &fields.holes,
        back_cell_mm: BACK_CELL_MM,
    };
    if let Some(solid) = &fields.solid {
        let cut = CutoutInput {
            width: fields.width,
            height: fields.height,
            pitch: fields.pitch,
            top: &fields.top,
            solid,
            edge_thickness: fields.edge_thickness,
            back_cell_mm: BACK_CELL_MM,
        };
        let width = (fields.width - 1) as f64 * fields.pitch;
        let mut mesh = match p.shape {
            Shape::Flat { orientation } => build_cutout(
                &cut,
                &FlatSurface {
                    upright: orientation == Orientation::Upright,
                },
            )?,
            Shape::Curved { arc_deg } | Shape::NightLight { arc_deg, .. } if arc_deg > 0.0 => {
                build_cutout(
                    &cut,
                    &ArcSurface {
                        radius: p.width_mm / arc_deg.to_radians(),
                        width,
                    },
                )?
            }
            _ => build_cutout(&cut, &FlatSurface { upright: true })?,
        };
        mesh.center_on_bed();
        return Ok(mesh);
    }
    let mut mesh = match p.shape {
        Shape::NightLight { .. } => unreachable!("night lights always use the cutout builder"),
        Shape::Sphere { .. } => unreachable!("spheres are built above"),
        Shape::Flat { orientation } => build_sheet(
            &input,
            &FlatSurface {
                upright: orientation == Orientation::Upright,
            },
        )?,
        Shape::Curved { arc_deg } => {
            let width = (fields.width - 1) as f64 * fields.pitch;
            let radius = width / arc_deg.to_radians();
            let deepest_back = fields.back_rows.iter().fold(0f32, |m, &b| m.min(b));
            if radius + (deepest_back as f64) < 1.0 {
                return Err(invalid("arc radius is too small for the base depth"));
            }
            build_sheet(&input, &ArcSurface { radius, width })?
        }
        Shape::Lampshade { .. } => {
            let surface = tube_surface(p).expect("lampshade has a tube surface");
            build_tube(
                &TubeInput {
                    columns: fields.width,
                    rows: fields.height,
                    pitch: fields.pitch,
                    top: &fields.top,
                    back_cell_mm: BACK_CELL_MM,
                },
                &surface,
            )?
        }
    };
    mesh.center_on_bed();
    Ok(mesh)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::demo_image;
    use ll_core::validate;

    fn params(json: &str) -> LithophaneParams {
        serde_json::from_str(json).unwrap()
    }

    const BASE_JSON: &str = r#"{
        "shape": { "kind": "flat" },
        "widthMm": 40, "heightMm": 30, "pitch": 0.25,
        "mapping": { "mode": "beerLambert", "tMin": 0.8, "tMax": 3.0, "tdMm": 3.0 }
    }"#;

    fn with(extra: &str) -> LithophaneParams {
        let mut v: serde_json::Value = serde_json::from_str(BASE_JSON).unwrap();
        let e: serde_json::Value = serde_json::from_str(extra).unwrap();
        for (k, val) in e.as_object().unwrap() {
            v[k] = val.clone();
        }
        serde_json::from_value(v).unwrap()
    }

    fn generate(p: &LithophaneParams) -> (Fields, Mesh) {
        let img = demo_image(320, 240);
        let f = prepare_fields(&img, p).unwrap();
        let m = build_mesh(&f, p).unwrap();
        (f, m)
    }

    #[test]
    fn parses_defaults() {
        let p = params(BASE_JSON);
        assert_eq!(
            p.shape,
            Shape::Flat {
                orientation: Orientation::Upright
            }
        );
        assert_eq!(p.holes.count, 0);
        assert_eq!(p.image.contrast, 1.0);
    }

    #[test]
    fn flat_upright_stands_on_bed() {
        let p = params(BASE_JSON);
        let (f, m) = generate(&p);
        assert_eq!((f.width, f.height), (161, 121));
        let r = validate(&m);
        assert!(r.is_watertight, "{r:?}");
        let (min, max) = m.bounds().unwrap();
        assert!(min.z.abs() < 1e-6 && (max.z - 30.0).abs() < 1e-4);
        assert!((max.x - min.x - 40.0).abs() < 1e-4);
        assert!(max.y - min.y <= 3.0 + 1e-4 && max.y - min.y >= 2.0);
    }

    #[test]
    fn frame_holes_and_base() {
        let p = with(
            r#"{
            "border": { "widthMm": 3 },
            "holes": { "count": 2, "diameterMm": 3, "offsetMm": 4, "padMm": 1.5 },
            "base": { "heightMm": 4, "frontMm": 3, "backMm": 3 }
        }"#,
        );
        let (f, m) = generate(&p);
        let r = validate(&m);
        assert!(r.is_watertight, "{r:?}");
        assert_eq!(r.genus, Some(2));
        // Base adds depth on both sides: 3 (frame) + 3 front + 3 back.
        let (min, max) = m.bounds().unwrap();
        assert!((max.y - min.y - 9.0).abs() < 1e-3, "{min:?} {max:?}");
        // Picture region excludes border and base rows.
        assert_eq!(f.processed_width, f.width - 2 * 12);
        assert_eq!(f.processed_height, f.height - 16 - 12);
    }

    #[test]
    fn curved_is_watertight_and_symmetric() {
        let p =
            with(r#"{ "shape": { "kind": "curved", "arcDeg": 120 }, "holes": { "count": 1 } }"#);
        let (_, m) = generate(&p);
        let r = validate(&m);
        assert!(r.is_watertight, "{r:?}");
        assert_eq!(r.genus, Some(1));
        let (min, max) = m.bounds().unwrap();
        assert!((min.x + max.x).abs() < 1e-3, "centred on X");
        // Chord of a 120° arc with arc length 40 mm: 2R sin(60°), R = 40 / (2π/3).
        let radius = 40.0 / (120f64.to_radians());
        assert!(max.x - min.x > 2.0 * radius * 60f64.to_radians().sin());
    }

    #[test]
    fn lampshade_is_a_closed_ring() {
        for (shape, outer) in [
            (
                r#"{ "kind": "lampshade", "topDiameterMm": 60, "bottomDiameterMm": 60 }"#,
                60.0,
            ),
            (
                r#"{ "kind": "lampshade", "topDiameterMm": 50, "bottomDiameterMm": 70, "reliefInside": false }"#,
                70.0 + 2.0 * 3.0 / 10f64.atan2(40.0).cos(),
            ),
        ] {
            let p = with(&format!(
                r#"{{ "shape": {shape}, "heightMm": 40, "pitch": 0.5, "border": {{ "widthMm": 3 }} }}"#
            ));
            let (f, m) = generate(&p);
            let r = validate(&m);
            assert!(r.is_watertight, "{r:?}");
            assert_eq!(r.genus, Some(1));
            let (min, max) = m.bounds().unwrap();
            assert!(min.z.abs() < 1e-6 && (max.z - 40.0).abs() < 1e-3);
            assert!(
                (max.x - min.x - outer).abs() < 0.05,
                "{} vs {outer}",
                max.x - min.x
            );
            assert_eq!(f.processed_width, f.width);
        }
    }

    #[test]
    fn lampshade_seam_is_continuous_and_unmirrored() {
        // Left half black, right half white: seen from outside, black must be on
        // the viewer's left, i.e. at lower angles when walking counter-clockwise.
        let p = with(
            r#"{ "shape": { "kind": "lampshade", "topDiameterMm": 40, "bottomDiameterMm": 40 }, "heightMm": 30, "pitch": 0.5 }"#,
        );
        let img = LumaImage::new(2, 1, vec![0, 65535]).unwrap();
        let f = prepare_fields(&img, &p).unwrap();
        let mid = f.height / 2 * f.width;
        let w = f.width;
        // relief_inside reverses columns; column w-1-c holds picture column c.
        assert!(
            f.top[mid + w - 1 - w / 8] > 2.5,
            "picture left (black) is thick"
        );
        assert!(
            f.top[mid + w - 1 - 7 * w / 8] < 1.2,
            "picture right (white) is thin"
        );
    }

    #[test]
    fn rejects_bad_parameters() {
        let img = demo_image(64, 48);
        for extra in [
            r#"{ "pitch": 0.01 }"#,
            r#"{ "border": { "widthMm": 25 } }"#,
            r#"{ "shape": { "kind": "curved", "arcDeg": 270 } }"#,
            r#"{ "holes": { "count": 3 } }"#,
            r#"{ "holes": { "count": 1, "diameterMm": 4, "offsetMm": 0.5 } }"#,
            r#"{ "shape": { "kind": "lampshade", "topDiameterMm": 20, "bottomDiameterMm": 200 } }"#,
            r#"{ "shape": { "kind": "lampshade", "topDiameterMm": 60, "bottomDiameterMm": 60 }, "border": { "widthMm": 20 } }"#,
        ] {
            let p = with(extra);
            assert!(prepare_fields(&img, &p).is_err(), "{extra} should fail");
        }
    }

    fn sphere(shape: &str, pitch: f64) -> LithophaneParams {
        with(&format!(
            r#"{{ "shape": {shape}, "widthMm": 1, "heightMm": 1, "pitch": {pitch}, "border": {{ "widthMm": 2 }} }}"#
        ))
    }

    #[test]
    fn sphere_parses_defaults() {
        let p = sphere(
            r#"{ "kind": "sphere", "diameterMm": 100, "openingDeg": 45 }"#,
            0.5,
        );
        assert_eq!(
            p.shape,
            Shape::Sphere {
                diameter_mm: 100.0,
                opening_deg: 45.0,
                relief_inside: true,
                collar: Collar::None
            }
        );
        let p = sphere(
            r#"{ "kind": "sphere", "diameterMm": 100, "openingDeg": 45, "reliefInside": false, "collar": { "kind": "puck", "diameterMm": 70 } }"#,
            0.5,
        );
        assert!(matches!(
            p.shape,
            Shape::Sphere { relief_inside: false, collar: Collar::Puck { diameter_mm }, .. } if diameter_mm == 70.0
        ));
        let [w, h] = sphere_picture_size(&p).unwrap();
        assert!((w - std::f64::consts::PI * 100.0).abs() < 1e-9);
        assert!((h - (50.0 * (std::f64::consts::PI - 45f64.to_radians()) - 4.0)).abs() < 1e-9);
    }

    #[test]
    fn sphere_collars_are_watertight_and_flat() {
        for (collar, inside, hole) in [
            (r#"{ "kind": "none" }"#, true, None),
            (r#"{ "kind": "none" }"#, false, None),
            (r#"{ "kind": "e14" }"#, true, Some(29.5)),
            (r#"{ "kind": "e27" }"#, false, Some(40.5)),
            (r#"{ "kind": "puck", "diameterMm": 60 }"#, true, Some(61.0)),
            (
                r#"{ "kind": "custom", "holeDiameterMm": 35 }"#,
                false,
                Some(35.0),
            ),
        ] {
            let p = sphere(
                &format!(
                    r#"{{ "kind": "sphere", "diameterMm": 100, "openingDeg": 50, "reliefInside": {inside}, "collar": {collar} }}"#
                ),
                0.6,
            );
            let (f, m) = generate(&p);
            let r = validate(&m);
            assert!(r.is_watertight, "{collar}: {r:?}");
            assert_eq!((r.genus, r.shells), (Some(0), 1), "{collar}");
            assert_eq!(f.processed_width, f.width);
            let (min, max) = m.bounds().unwrap();
            assert!(min.z.abs() < 1e-6, "{collar}: rests on the bed");
            let surface = sphere_surface(&p).unwrap();
            assert!((max.z - surface.height()).abs() < 1e-3, "{collar}");
            let on_bed: Vec<_> = (0..m.vertex_count() as u32)
                .map(|i| m.vertex(i))
                .filter(|v| v.z.abs() < 1e-4)
                .collect();
            // The relief can make the bounding box (and so the bed centring)
            // asymmetric; the bottom rings are exact circles about the axis.
            let (lo, hi) = on_bed
                .iter()
                .fold(([f64::MAX; 2], [f64::MIN; 2]), |(lo, hi), v| {
                    (
                        [lo[0].min(v.x), lo[1].min(v.y)],
                        [hi[0].max(v.x), hi[1].max(v.y)],
                    )
                });
            let (cx, cy) = ((lo[0] + hi[0]) * 0.5, (lo[1] + hi[1]) * 0.5);
            let rho = |x: f64, y: f64| (x - cx).hypot(y - cy);
            let outer_rim = surface.rim().outer_radius;
            assert!(
                on_bed
                    .iter()
                    .any(|v| (rho(v.x, v.y) - outer_rim).abs() < 0.05)
            );
            if let Some(d) = hole {
                // The flange underside lies on the bed out to the hole edge.
                let edge = on_bed
                    .iter()
                    .filter(|v| (rho(v.x, v.y) - d * 0.5).abs() < 0.05)
                    .count();
                assert!(edge >= 8, "{collar}: {edge}");
                let flange_top = surface.frame;
                let min_r = (0..m.vertex_count() as u32)
                    .map(|i| m.vertex(i))
                    .filter(|v| v.z < flange_top - 0.01)
                    .filter(|v| rho(v.x, v.y) < d * 0.5 - 0.05)
                    .count();
                assert_eq!(min_r, 0, "{collar}: nothing reaches into the hole");
            }
        }
    }

    #[test]
    fn sphere_picture_is_upright_and_unmirrored() {
        // Left half black (thick), right half white (thin). Seen from −Y, the
        // front, black must be on the viewer's left (−X).
        let img = LumaImage::new(2, 1, vec![0, 65535]).unwrap();
        // Top half black, bottom half white: thick near the top pole.
        let img_v = LumaImage::new(1, 2, vec![0, 65535]).unwrap();
        for inside in [true, false] {
            let p = sphere(
                &format!(
                    r#"{{ "kind": "sphere", "diameterMm": 80, "openingDeg": 50, "reliefInside": {inside} }}"#
                ),
                0.6,
            );
            // Keep test on [x, y, z].
            let mean_t = |img: &LumaImage, keep: &dyn Fn([f64; 3]) -> bool| {
                let m = build_mesh(&prepare_fields(img, &p).unwrap(), &p).unwrap();
                let (sum, n) = (0..m.vertex_count() as u32)
                    .filter(|&i| keep(m.vertex(i).to_array()))
                    .fold((0.0, 0), |(s, n), i| (s + m.thickness[i as usize], n + 1));
                assert!(n > 10);
                sum / n as f32
            };
            let height = sphere_surface(&p).unwrap().height();
            // The 2-pixel pictures ramp between pixel centres, so probe a
            // quarter turn either side of the front (picture x = 1/4 and 3/4).
            let side = |[_, y, z]: [f64; 3]| (z - height * 0.5).abs() < 5.0 && y.abs() < 10.0;
            let left = mean_t(&img, &|v| side(v) && v[0] < -20.0);
            let right = mean_t(&img, &|v| side(v) && v[0] > 20.0);
            assert!(left > 2.5 && right < 1.2, "{inside}: {left} {right}");
            let upper = mean_t(&img_v, &|v| (v[2] - height * 0.93).abs() < 1.5);
            let lower = mean_t(&img_v, &|v| (v[2] - height * 0.2).abs() < 1.5);
            assert!(upper > 2.5 && lower < 1.2, "{inside}: {upper} {lower}");
        }
    }

    #[test]
    fn sphere_rejects_bad_parameters() {
        let img = demo_image(64, 48);
        for (shape, extra) in [
            (
                r#"{ "kind": "sphere", "diameterMm": 20, "openingDeg": 45 }"#,
                "",
            ),
            (
                r#"{ "kind": "sphere", "diameterMm": 100, "openingDeg": 5 }"#,
                "",
            ),
            (
                r#"{ "kind": "sphere", "diameterMm": 100, "openingDeg": 95 }"#,
                "",
            ),
            (
                r#"{ "kind": "sphere", "diameterMm": 60, "openingDeg": 20, "collar": { "kind": "e27" } }"#,
                "",
            ),
            (
                r#"{ "kind": "sphere", "diameterMm": 60, "openingDeg": 45, "collar": { "kind": "custom", "holeDiameterMm": -3 } }"#,
                "",
            ),
            (
                r#"{ "kind": "sphere", "diameterMm": 100, "openingDeg": 45 }"#,
                r#", "holes": { "count": 1 }"#,
            ),
            (
                r#"{ "kind": "sphere", "diameterMm": 100, "openingDeg": 45 }"#,
                r#", "base": { "heightMm": 4 }"#,
            ),
            (
                r#"{ "kind": "sphere", "diameterMm": 100, "openingDeg": 45 }"#,
                r#", "outline": { "kind": "heart" }"#,
            ),
            (
                r#"{ "kind": "sphere", "diameterMm": 300, "openingDeg": 45 }"#,
                r#", "pitch": 0.05"#,
            ),
        ] {
            let p = with(&format!(r#"{{ "shape": {shape}{extra} }}"#));
            let err = prepare_fields(&img, &p).expect_err(&format!("{shape}{extra} should fail"));
            assert!(matches!(err, GenerateError::InvalidParameter(_)), "{err}");
        }
    }

    #[test]
    #[ignore = "timing benchmark; run with --ignored --nocapture"]
    fn sphere_120mm_timing() {
        let p = sphere(
            r#"{ "kind": "sphere", "diameterMm": 120, "openingDeg": 45, "collar": { "kind": "e27" } }"#,
            0.15,
        );
        let img = demo_image(1600, 1200);
        let t0 = std::time::Instant::now();
        let f = prepare_fields(&img, &p).unwrap();
        let t1 = std::time::Instant::now();
        let m = build_mesh(&f, &p).unwrap();
        let t2 = std::time::Instant::now();
        let r = validate(&m);
        assert!(r.is_watertight, "{r:?}");
        println!(
            "sphere 120 mm @ 0.15 mm: {} triangles, {} vertices, prepare {:?}, build {:?}, validate {:?}",
            m.triangle_count(),
            m.vertex_count(),
            t1 - t0,
            t2 - t1,
            t2.elapsed()
        );
    }
    #[test]
    fn darker_pixels_are_thicker() {
        let p = params(BASE_JSON);
        let img = LumaImage::new(2, 1, vec![0, 65535]).unwrap();
        let f = prepare_fields(&img, &p).unwrap();
        let mid = f.height / 2 * f.width;
        assert!(f.top[mid + 2] > 2.9, "left (black) is thick");
        assert!(f.top[mid + f.width - 3] < 0.9, "right (white) is thin");
    }
}
