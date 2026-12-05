//! Bounded Jolt mesh construction from an admitted global height packet.

use super::jolt::{TerrainHeightfieldDesc, Vec3f64};
use crate::math::Vec3;
use crate::world::{
    earth_spawn_imagery_residency::spherical_geodetic_degrees_from_unit,
    relief_packet::GlobalReliefPacket,
};

fn body_fixed_geodetic_degrees(relative: Vec3) -> Result<(f64, f64), String> {
    let r = relative.length();
    if !r.is_finite() || r <= 0.0 {
        return Err("geodetic radius".into());
    }
    let unit = [relative.x / r, relative.y / r, relative.z / r];
    if unit.iter().any(|v| !v.is_finite()) {
        return Err("geodetic components".into());
    }
    Ok(spherical_geodetic_degrees_from_unit(unit))
}

fn sample(packet: &GlobalReliefPacket, relative: Vec3f64) -> Result<f64, String> {
    sample_at(relative, |lat, lon| packet.coarse_height_at(lat, lon).map(f64::from))
}

fn sample_at(
    relative: Vec3f64,
    height: impl Fn(f64, f64) -> Result<f64, &'static str>,
) -> Result<f64, String> {
    let (lat, lon) = body_fixed_geodetic_degrees(Vec3::new(relative.x, relative.y, relative.z))?;
    height(lat, lon).map_err(str::to_owned)
}

/// Build one square contact patch, without changing collision or render ownership.
pub fn build_etopo_contact_patch(
    packet: &GlobalReliefPacket,
    center: Vec3f64,
    focus: Vec3f64,
    cells: usize,
    spacing: f64,
) -> Result<TerrainHeightfieldDesc, String> {
    build_contact_patch(
        packet.body_radius(),
        packet.height_bounds(),
        center,
        focus,
        cells,
        spacing,
        |relative| sample(packet, relative),
    )
}

pub fn build_fine_etopo_contact_patch(
    window: &crate::world::fine_relief::FineReliefWindow,
    center: Vec3f64,
    focus: Vec3f64,
    cells: usize,
    spacing: f64,
) -> Result<TerrainHeightfieldDesc, String> {
    build_contact_patch(
        window.body_radius(),
        window.height_bounds(),
        center,
        focus,
        cells,
        spacing,
        |relative| sample_at(relative, |lat, lon| window.height_at(lat, lon)),
    )
}

fn build_contact_patch(
    radius: f64,
    (min_height, max_height): (f64, f64),
    center: Vec3f64,
    focus: Vec3f64,
    cells: usize,
    spacing: f64,
    sample: impl Fn(Vec3f64) -> Result<f64, String>,
) -> Result<TerrainHeightfieldDesc, String> {
    let half = cells as f64 * spacing * 0.5;
    if !(1..=32).contains(&cells)
        || !spacing.is_finite()
        || spacing <= 0.0
        || half > 512.0
        || !center.to_array().iter().all(|v| v.is_finite())
    {
        return Err("invalid ETOPO contact patch budget or center".into());
    }

    let focus = focus.sub(center);
    let (lat, lon) = body_fixed_geodetic_degrees(Vec3::new(focus.x, focus.y, focus.z))?;
    let (sin_lat, cos_lat) = lat.to_radians().sin_cos();
    let (sin_lon, cos_lon) = lon.to_radians().sin_cos();
    let east = Vec3f64::new(cos_lon, 0.0, -sin_lon);
    let up = focus.normalized();
    let south = Vec3f64::new(sin_lat * sin_lon, -cos_lat, sin_lat * cos_lon);
    let anchor_radius = radius + sample(focus)?;
    let origin = center.add(up.scale(anchor_radius));
    let mut heights = Vec::with_capacity((cells + 1).pow(2));
    for iz in 0..=cells {
        for ix in 0..=cells {
            let x = ix as f64 * spacing - half;
            let z = iz as f64 * spacing - half;
            let tangent = east.scale(x).add(south.scale(z));
            let offset_sq = x * x + z * z;
            // The concentric min/max shells bracket the positive local-up roots.
            let shell_height = |h: f64| ((radius + h).powi(2) - offset_sq).sqrt();
            let (mut lo, mut hi) = (
                shell_height(min_height) - 0.001,
                shell_height(max_height) + 0.001,
            );
            if !lo.is_finite() || !hi.is_finite() {
                return Err("ETOPO contact patch outside radial domain".into());
            }
            for _ in 0..32 {
                let mid = (lo + hi) * 0.5;
                let p = tangent.add(up.scale(mid));
                if p.length() - radius <= sample(p)? {
                    lo = mid;
                } else {
                    hi = mid;
                }
            }
            heights.push(((lo + hi) * 0.5 - anchor_radius) as f32);
        }
    }
    Ok(TerrainHeightfieldDesc {
        origin,
        east: east.to_array(),
        up: up.to_array(),
        south: south.to_array(),
        cells,
        spacing,
        min_x: -half,
        min_z: -half,
        heights,
    })
}

/// Serialize the checked triangle lattice using the shared v1 scene ABI.
pub(crate) fn pack_contact_patch(
    patch: &TerrainHeightfieldDesc,
    render_origin: Vec3f64,
) -> Result<Vec<f32>, String> {
    use crate::scene::surface_packets::{contract::terrain as t, terrain_origins};
    if !(1..=32).contains(&patch.cells) || patch.heights.len() != (patch.cells + 1).pow(2) {
        return Err("invalid contact patch dimensions".into());
    }
    let mut data = vec![0.0; t::HEADER_FLOATS];
    data[t::HDR_VERSION] = t::VERSION as f32;
    data[t::HDR_ENABLED] = 1.0;
    data[t::HDR_CELLS] = patch.cells as f32;
    data[t::HDR_SPACING] = patch.spacing as f32;
    let span = patch.cells as f64 * patch.spacing;
    data[t::HDR_MIN_X] = patch.min_x as f32;
    data[t::HDR_MAX_X] = (patch.min_x + span) as f32;
    data[t::HDR_MIN_Z] = patch.min_z as f32;
    data[t::HDR_MAX_Z] = (patch.min_z + span) as f32;
    data[t::HDR_MIN_Y] = patch
        .heights
        .iter()
        .copied()
        .fold(f32::INFINITY, f32::min);
    data[t::HDR_MAX_Y] = patch
        .heights
        .iter()
        .copied()
        .fold(f32::NEG_INFINITY, f32::max);
    for (offset, vector) in [
        (t::HDR_ORIGIN_X, patch.origin.sub(render_origin).to_array()),
        (t::HDR_EAST_X, patch.east),
        (t::HDR_UP_X, patch.up),
        (t::HDR_SOUTH_X, patch.south),
    ] {
        data[offset..offset + 3].copy_from_slice(&vector.map(|v| v as f32));
    }
    data.extend_from_slice(&patch.heights);
    terrain_origins(&data)?;
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::default_relief::load_default_relief;

    #[test]
    fn etopo_contact_vertices_match_radial_height_at_poles_and_dateline() {
        let field = load_default_relief(6_371_000.0).unwrap();
        let center = Vec3f64::new(1e12, -2e12, 3e12);
        for (lat, lon) in [
            (90.0f64, 0.0f64),
            (-90.0, 180.0),
            (23.0, 179.999),
            (23.0, -179.999),
        ] {
            let (s, c) = lat.to_radians().sin_cos();
            let (x, z) = lon.to_radians().sin_cos();
            let focus = center.add(Vec3f64::new(c * x, s, c * z).scale(field.body_radius()));
            let patch = build_etopo_contact_patch(&field, center, focus, 8, 32.0).unwrap();
            for (i, &y) in patch.heights.iter().enumerate() {
                let x = patch.min_x + (i % 9) as f64 * patch.spacing;
                let z = patch.min_z + (i / 9) as f64 * patch.spacing;
                let p = patch
                    .origin
                    .sub(center)
                    .add(Vec3f64::from_array(patch.east).scale(x))
                    .add(Vec3f64::from_array(patch.south).scale(z))
                    .add(Vec3f64::from_array(patch.up).scale(f64::from(y)));
                let error = p.length() - field.body_radius() - sample(&field, p).unwrap();
                assert!(
                    error.abs() < 0.005,
                    "site {lat}/{lon}, vertex {i}: {error} m"
                );
            }
        }
    }

    #[test]
    fn etopo_contact_rejects_bad_coordinates_and_oversized_grids() {
        let field = load_default_relief(6_371_000.0).unwrap();
        let center = Vec3f64::new(0.0, 0.0, 0.0);
        let focus = Vec3f64::new(0.0, 0.0, field.body_radius());
        for (cells, spacing) in [(0, 1.0), (33, 1.0), (32, 33.0), (8, f64::NAN), (8, 0.0)] {
            assert!(build_etopo_contact_patch(&field, center, focus, cells, spacing).is_err());
        }
        assert!(build_etopo_contact_patch(&field, center, center, 8, 32.0).is_err());
    }
}