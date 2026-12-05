//! Pure shared surface packet admission and immutable origin metadata for rebasing.
#[allow(dead_code)]
pub(crate) mod contract {
    include!(concat!(env!("OUT_DIR"), "/surface-contract.rs"));
}
use contract::{terrain as t, water as w};
use crate::math::Vec3;

/// Same two-triangle lattice used by GPU intersection and the Jolt heightfield.
pub(crate) fn ground_clearance(p: &[f32], point: Vec3) -> Option<(f64, Vec3)> {
    let v = |i| Vec3::new(p[i] as f64, p[i + 1] as f64, p[i + 2] as f64);
    let up = v(t::HDR_UP_X);
    let delta = point.sub(v(t::HDR_ORIGIN_X));
    let cells = p[t::HDR_CELLS] as usize;
    let x = (delta.dot(v(t::HDR_EAST_X)) - p[t::HDR_MIN_X] as f64) / p[t::HDR_SPACING] as f64;
    let z = (delta.dot(v(t::HDR_SOUTH_X)) - p[t::HDR_MIN_Z] as f64) / p[t::HDR_SPACING] as f64;
    if !(0.0..=cells as f64).contains(&x) || !(0.0..=cells as f64).contains(&z) {
        return None;
    }
    let i = (x.floor() as usize).min(cells - 1);
    let j = (z.floor() as usize).min(cells - 1);
    let u = x - i as f64;
    let v = z - j as f64;
    let n = t::HEADER_FLOATS + j * (cells + 1) + i;
    let [a, b, c, d] = [p[n], p[n + 1], p[n + cells + 1], p[n + cells + 2]].map(f64::from);
    let height = if u + v <= 1. {
        a * (1. - u - v) + b * u + c * v
    } else {
        b * (1. - v) + c * (1. - u) + d * (u + v - 1.)
    };
    Some((delta.dot(up) - height, up))
}

const fn contiguous(x: usize, y: usize, z: usize, limit: usize) {
    assert!(
        y == x + 1 && z == x + 2 && z < limit,
        "Surface ABI vectors must remain contiguous XYZ"
    );
}
const _: () = {
    contiguous(
        t::HDR_ORIGIN_X,
        t::HDR_ORIGIN_Y,
        t::HDR_ORIGIN_Z,
        t::HEADER_FLOATS,
    );
    contiguous(
        t::HDR_EAST_X,
        t::HDR_EAST_Y,
        t::HDR_EAST_Z,
        t::HEADER_FLOATS,
    );
    contiguous(t::HDR_UP_X, t::HDR_UP_Y, t::HDR_UP_Z, t::HEADER_FLOATS);
    contiguous(
        t::HDR_SOUTH_X,
        t::HDR_SOUTH_Y,
        t::HDR_SOUTH_Z,
        t::HEADER_FLOATS,
    );
    contiguous(
        w::HDR_ORIGIN_X,
        w::HDR_ORIGIN_Y,
        w::HDR_ORIGIN_Z,
        w::HEADER_FLOATS,
    );
    contiguous(
        w::HDR_EAST_X,
        w::HDR_EAST_Y,
        w::HDR_EAST_Z,
        w::HEADER_FLOATS,
    );
    contiguous(w::HDR_UP_X, w::HDR_UP_Y, w::HDR_UP_Z, w::HEADER_FLOATS);
    contiguous(
        w::HDR_SOUTH_X,
        w::HDR_SOUTH_Y,
        w::HDR_SOUTH_Z,
        w::HEADER_FLOATS,
    );
};

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct SurfaceOrigin {
    pub float_offset: usize,
    pub position: [f64; 3],
}

#[cfg(feature = "native-jolt")]
pub(crate) fn jolt_heightfield(
    data: &[f32],
    render_origin: Vec3,
) -> Result<crate::physics::jolt::TerrainHeightfieldDesc, String> {
    use crate::physics::jolt::{TerrainHeightfieldDesc, Vec3f64};
    finite(data)?;
    let local_origin = terrain_patch(data)?.position;
    let origin = render_origin.add(Vec3::new(local_origin[0], local_origin[1], local_origin[2]));
    let vector = |offset| [data[offset], data[offset + 1], data[offset + 2]].map(f64::from);
    Ok(TerrainHeightfieldDesc {
        origin: Vec3f64::new(origin.x, origin.y, origin.z),
        east: vector(t::HDR_EAST_X),
        up: vector(t::HDR_UP_X),
        south: vector(t::HDR_SOUTH_X),
        cells: data[t::HDR_CELLS] as usize,
        spacing: f64::from(data[t::HDR_SPACING]),
        min_x: f64::from(data[t::HDR_MIN_X]),
        min_z: f64::from(data[t::HDR_MIN_Z]),
        heights: data[t::HEADER_FLOATS..].to_vec(),
    })
}

fn index(value: f32, max: usize) -> Result<usize, String> {
    if !value.is_finite() || value < 0. || value.fract() != 0. || f64::from(value) > max as f64 {
        return Err("Surface packet integer outside its ABI range".into());
    }
    Ok(value as usize)
}
fn finite(data: &[f32]) -> Result<(), String> {
    if data.iter().any(|v| !v.is_finite()) {
        return Err("Nonfinite surface packet".into());
    }
    Ok(())
}
fn frame(
    data: &[f32],
    origin: usize,
    east: usize,
    up: usize,
    south: usize,
) -> Result<SurfaceOrigin, String> {
    let vector = |offset: usize| {
        [
            data[offset] as f64,
            data[offset + 1] as f64,
            data[offset + 2] as f64,
        ]
    };
    let axes = [vector(east), vector(up), vector(south)];
    let dot = |a: [f64; 3], b: [f64; 3]| a.into_iter().zip(b).map(|(a, b)| a * b).sum::<f64>();
    let [a, b, _] = axes;
    let cross = [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ];
    if axes.iter().any(|a| (dot(*a, *a) - 1.).abs() > 1e-4)
        || dot(axes[0], axes[1]).abs() > 1e-4
        || dot(axes[0], axes[2]).abs() > 1e-4
        || dot(axes[1], axes[2]).abs() > 1e-4
        || (dot(cross, axes[2]) - 1.).abs() > 1e-4
    {
        return Err("Surface frame is not right-handed orthonormal east/up/south".into());
    }
    Ok(SurfaceOrigin {
        float_offset: origin,
        position: vector(origin),
    })
}
fn terrain_patch(data: &[f32]) -> Result<SurfaceOrigin, String> {
    if data.len() < t::HEADER_FLOATS
        || data[t::HDR_VERSION] != t::VERSION as f32
        || data[t::HDR_ENABLED] != 1.
    {
        return Err("Expected an enabled v1 terrain patch".into());
    }
    let cells = index(data[t::HDR_CELLS], t::MAX_CELLS)?;
    if cells == 0
        || data.len() != t::HEADER_FLOATS + (cells + 1) * (cells + 1)
        || data[t::HDR_SPACING] <= 0.
        || data[t::HDR_MIN_X] >= data[t::HDR_MAX_X]
        || data[t::HDR_MIN_Z] >= data[t::HDR_MAX_Z]
        || data[t::HDR_MIN_Y] > data[t::HDR_MAX_Y]
    {
        return Err("Terrain dimensions or payload length differ from ABI".into());
    }
    let span = data[t::HDR_SPACING] as f64 * cells as f64;
    for (min, max) in [(t::HDR_MIN_X, t::HDR_MAX_X), (t::HDR_MIN_Z, t::HDR_MAX_Z)] {
        let scale = (data[min] as f64)
            .abs()
            .max((data[max] as f64).abs())
            .max(span)
            .max(1.);
        if ((data[max] as f64 - data[min] as f64) - span).abs() > 8. * f32::EPSILON as f64 * scale {
            return Err("Terrain lattice span differs from cells/spacing".into());
        }
    }
    if data[t::HEADER_FLOATS..]
        .iter()
        .any(|h| *h < data[t::HDR_MIN_Y] || *h > data[t::HDR_MAX_Y])
    {
        return Err("Terrain heights exceed declared bounds".into());
    }
    frame(
        data,
        t::HDR_ORIGIN_X,
        t::HDR_EAST_X,
        t::HDR_UP_X,
        t::HDR_SOUTH_X,
    )
}
pub(crate) fn terrain_origins(data: &[f32]) -> Result<Vec<SurfaceOrigin>, String> {
    finite(data)?;
    if data.len() < t::HEADER_FLOATS || data.len() > t::CAPACITY_FLOATS {
        return Err("Terrain packet exceeds shared capacity or lacks header".into());
    }
    if data[t::HDR_ENABLED] == 0. {
        if data.len() != t::HEADER_FLOATS
            || ![0., t::VERSION as f32].contains(&data[t::HDR_VERSION])
        {
            return Err("Invalid disabled terrain header".into());
        }
        return Ok(Vec::new());
    }
    if data[t::HDR_ENABLED] != 1. {
        return Err("Invalid terrain enabled marker".into());
    }
    if data[t::HDR_VERSION] == t::VERSION as f32 {
        return Ok(vec![terrain_patch(data)?]);
    }
    if data[t::HDR_VERSION] != t::VERSION_2 as f32
        || index(data[t::DIR_USED_FLOAT_COUNT], t::CAPACITY_FLOATS)? != data.len()
    {
        return Err("Invalid terrain collection version/used size".into());
    }
    let count = index(data[t::DIR_PATCH_COUNT], t::MAX_PATCHES)?;
    if count < 2 {
        return Err("Terrain collection requires multiple patches".into());
    }
    let mut origins = Vec::with_capacity(count);
    let mut cursor = t::HEADER_FLOATS;
    for i in 0..count {
        if index(data[t::DIR_OFFSET_BASE + i], data.len())? != cursor
            || data.len() - cursor < t::HEADER_FLOATS
        {
            return Err("Terrain directory is overlapping, truncated or noncontiguous".into());
        }
        let cells = index(data[cursor + t::HDR_CELLS], t::MAX_CELLS)?;
        let end = cursor + t::HEADER_FLOATS + (cells + 1) * (cells + 1);
        let patch = data
            .get(cursor..end)
            .ok_or("Truncated terrain collection payload")?;
        let mut origin = terrain_patch(patch)?;
        origin.float_offset += cursor;
        origins.push(origin);
        cursor = end;
    }
    if cursor != data.len() {
        return Err("Unexpected trailing terrain collection payload".into());
    }
    Ok(origins)
}
pub(crate) fn water_origin(data: &[f32]) -> Result<Option<SurfaceOrigin>, String> {
    finite(data)?;
    if data.len() != w::HEADER_FLOATS {
        return Err("Water packet must match shared header size".into());
    }
    if data[w::HDR_ENABLED] == 0. {
        if ![0., w::VERSION as f32].contains(&data[w::HDR_VERSION]) {
            return Err("Invalid disabled water version".into());
        }
        return Ok(None);
    }
    if data[w::HDR_VERSION] != w::VERSION as f32
        || data[w::HDR_ENABLED] != 1.
        || data[w::HDR_RADIUS] <= 0.
        || !(0.0..=1.0).contains(&data[w::HDR_ROUGHNESS])
        || data[w::HDR_IOR] <= 1.
        || !(0.0..=1.0).contains(&data[w::HDR_STORM])
        || data[w::HDR_WIND_SPEED] < 0.
        || data[w::HDR_ABSORPTION_R..=w::HDR_ABSORPTION_B]
            .iter()
            .any(|v| *v < 0.)
    {
        return Err("Invalid water dimensions or optical/weather parameters".into());
    }
    let iterations = index(data[w::HDR_SURFACE_ITERATIONS], w::MAX_SURFACE_ITERATIONS)?;
    if iterations < w::DEFAULT_SURFACE_ITERATIONS
        || index(data[w::HDR_RESERVED_2], 2).is_err()
        || (f64::from(data[w::HDR_WIND_DIR_X]).hypot(f64::from(data[w::HDR_WIND_DIR_Z])) - 1.).abs()
            > 1e-4
    {
        return Err("Invalid water iteration budget/wind/diagnostic mode".into());
    }
    frame(
        data,
        w::HDR_ORIGIN_X,
        w::HDR_EAST_X,
        w::HDR_UP_X,
        w::HDR_SOUTH_X,
    )
    .map(Some)
}
pub(crate) fn rebase(origin: SurfaceOrigin, shift: [f64; 3]) -> Result<[f32; 3], String> {
    let mut out = [0.; 3];
    for i in 0..3 {
        let value = origin.position[i] + shift[i];
        out[i] = value as f32;
        if !shift[i].is_finite() || !value.is_finite() || !out[i].is_finite() {
            return Err("Surface rebase exceeds finite camera-relative range".into());
        }
    }
    Ok(out)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    pub(crate) fn patch(cells: usize, x: f32) -> Vec<f32> {
        let mut p = vec![2.; t::HEADER_FLOATS + (cells + 1) * (cells + 1)];
        p[..t::HEADER_FLOATS].fill(0.);
        p[t::HDR_VERSION] = t::VERSION as f32;
        p[t::HDR_ENABLED] = 1.;
        p[t::HDR_CELLS] = cells as f32;
        p[t::HDR_SPACING] = 1.;
        p[t::HDR_MAX_X] = cells as f32;
        p[t::HDR_MAX_Z] = cells as f32;
        p[t::HDR_MIN_Y] = 2.;
        p[t::HDR_MAX_Y] = 2.;
        p[t::HDR_ORIGIN_X] = x;
        p[t::HDR_EAST_X] = 1.;
        p[t::HDR_UP_Y] = 1.;
        p[t::HDR_SOUTH_Z] = 1.;
        p
    }
    #[test]
    fn terrain_accepts_v1_v2_and_rejects_invalid_directories() {
        let a = patch(2, 3.);
        let b = patch(1, -4.);
        assert_eq!(terrain_origins(&a).unwrap()[0].position, [3., 0., 0.]);
        let mut p = vec![0.; t::HEADER_FLOATS];
        p[t::HDR_VERSION] = t::VERSION_2 as f32;
        p[t::HDR_ENABLED] = 1.;
        p[t::DIR_PATCH_COUNT] = 2.;
        p[t::DIR_OFFSET_BASE] = p.len() as f32;
        p.extend(&a);
        p[t::DIR_OFFSET_BASE + 1] = p.len() as f32;
        p.extend(&b);
        p[t::DIR_USED_FLOAT_COUNT] = p.len() as f32;
        assert_eq!(terrain_origins(&p).unwrap().len(), 2);
        p[t::DIR_OFFSET_BASE + 1] = t::HEADER_FLOATS as f32;
        assert!(terrain_origins(&p).is_err());
        let mut bad = a.clone();
        bad.pop();
        assert!(terrain_origins(&bad).is_err());
        let mut bad = a.clone();
        bad[t::HDR_CELLS] = 0.5;
        assert!(terrain_origins(&bad).is_err());
        let mut bad = a;
        bad[t::HDR_UP_Y] = -1.;
        assert!(terrain_origins(&bad).is_err());
    }
    #[test]
    fn repeated_rebase_uses_immutable_local_base() {
        let origin = SurfaceOrigin {
            float_offset: 10,
            position: [3.25, -4., 0.],
        };
        assert_eq!(rebase(origin, [0.01, 0., 0.]).unwrap(), [3.26, -4., 0.]);
        let _ = rebase(origin, [1000., 0., 0.]).unwrap();
        assert_eq!(rebase(origin, [0.01, 0., 0.]).unwrap(), [3.26, -4., 0.]);
        assert!(rebase(origin, [f64::INFINITY, 0., 0.]).is_err());
    }
    #[test]
    fn actual_shared_js_packets_pass_native_admission() {
        let script = r#"
import fs from 'node:fs'; import vm from 'node:vm';
const c=vm.createContext({window:{}});
for(const file of ['world','terrain/height-grid','terrain/runtime-patch','water/basin','water/planet-basin','terrain/gpu-packet','water/gpu-packet']) {
  vm.runInContext(fs.readFileSync(`engine/${file}.js`,'utf8'),c);
}
const a=c.window;
const body={center:{x:1e12,y:-1e12,z:1e12},radius:6371000,geodeticModel:'sphere'};
const create=()=>a.EnginePlanetWaterBasin.createPlanetBasin({body,anchor:{lat:23,lon:57,height:0},basin:{halfExtent:32,spacing:4,lakeRadius:20,islandRadius:6}});
const first=create(), second=create(), origin=first.terrainPatch.frame.origin;
process.stdout.write(JSON.stringify({
  terrain:Array.from(a.EngineTerrainGpuPacket.pack(first.terrainPatch,origin)),
  collection:Array.from(a.EngineTerrainGpuPacket.packCollection([first.terrainPatch,second.terrainPatch],origin)),
  water:Array.from(a.EngineWaterGpuPacket.pack([first.water],origin))
}));
"#;
        let mut command = std::process::Command::new("node");
        command
            .args(["--input-type=module", "-e", script])
            .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/.."));
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let output = command.output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let packets: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        let floats = |key: &str| {
            packets[key]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_f64().unwrap() as f32)
                .collect::<Vec<_>>()
        };
        assert_eq!(terrain_origins(&floats("terrain")).unwrap().len(), 1);
        assert_eq!(terrain_origins(&floats("collection")).unwrap().len(), 2);
        assert!(water_origin(&floats("water")).unwrap().is_some());
    }

    #[cfg(feature = "native-jolt")]
    #[test]
    fn jolt_heightfield_matches_gpu_ground_clearance_on_authored_packets() {
        use crate::physics::jolt::{JoltWorld, Vec3f64};
        use crate::scene::{ActiveScene, GameSceneKind};
        for kind in [GameSceneKind::Planet, GameSceneKind::Forest, GameSceneKind::Lake] {
            let ActiveScene::Planet(planet) = ActiveScene::new(kind) else {
                panic!("expected planet scene");
            };
            let packet = planet.terrain_packet().expect("authored terrain");
            let render_origin = planet.render_origin;
            let jolt = jolt_heightfield(packet, render_origin).unwrap();
            let mut jolt_world = JoltWorld::create().unwrap();
            jolt_world.configure_terrain(Some(jolt)).unwrap();
            let cells = packet[t::HDR_CELLS] as usize;
            let spacing = f64::from(packet[t::HDR_SPACING]);
            let east = Vec3::new(
                f64::from(packet[t::HDR_EAST_X]),
                f64::from(packet[t::HDR_EAST_Y]),
                f64::from(packet[t::HDR_EAST_Z]),
            );
            let south = Vec3::new(
                f64::from(packet[t::HDR_SOUTH_X]),
                f64::from(packet[t::HDR_SOUTH_Y]),
                f64::from(packet[t::HDR_SOUTH_Z]),
            );
            let up = Vec3::new(
                f64::from(packet[t::HDR_UP_X]),
                f64::from(packet[t::HDR_UP_Y]),
                f64::from(packet[t::HDR_UP_Z]),
            );
            let origin = Vec3::new(
                f64::from(packet[t::HDR_ORIGIN_X]),
                f64::from(packet[t::HDR_ORIGIN_Y]),
                f64::from(packet[t::HDR_ORIGIN_Z]),
            );
            for j in (1..cells).step_by(cells.saturating_sub(1).max(1)) {
                for i in (1..cells).step_by(cells.saturating_sub(1).max(1)) {
                    let x = f64::from(packet[t::HDR_MIN_X]) + i as f64 * spacing;
                    let z = f64::from(packet[t::HDR_MIN_Z]) + j as f64 * spacing;
                    let local = origin
                        .add(east.scale(x))
                        .add(south.scale(z))
                        .add(up.scale(0.25));
                    let world_pos = render_origin.add(local);
                    let (gpu_gap, _) = planet.ground_clearance(local).unwrap();
                    let (jolt_gap, normal) = jolt_world
                        .terrain_support(
                            Vec3f64::new(world_pos.x, world_pos.y, world_pos.z),
                            0.0,
                        )
                        .unwrap();
                    // Jolt reports the normal distance, not the local-up clearance.
                    let normal_gap = gpu_gap * normal.dot(Vec3f64::new(up.x, up.y, up.z));
                    assert!(
                        (normal_gap - jolt_gap).abs() < 1e-3,
                        "scene mismatch packet={normal_gap} jolt={jolt_gap}"
                    );
                }
            }
        }
    }

    #[cfg(feature = "native-jolt")]
    #[test]
    fn packed_etopo_contact_round_trip_matches_jolt_lattice() {
        use crate::physics::{
            etopo_contact::{build_etopo_contact_patch, pack_contact_patch},
            jolt::{JoltWorld, Vec3f64},
        };
        use crate::world::default_relief::load_default_relief;
        let field = load_default_relief(6_371_000.0).unwrap();
        let render_origin = Vec3::new(1e12, -1e12, 1e12);
        let center = Vec3f64::new(render_origin.x, render_origin.y, render_origin.z);
        let focus = center.add(Vec3f64::new(0.0, 0.0, field.body_radius()));
        let patch = build_etopo_contact_patch(&field, center, focus, 8, 32.0).unwrap();
        let packed = pack_contact_patch(&patch, center).unwrap();
        terrain_origins(&packed).unwrap();
        let jolt = jolt_heightfield(
            &packed,
            render_origin,
        )
        .unwrap();
        assert_eq!(jolt.heights, patch.heights);
        assert_eq!(jolt.cells, patch.cells);
        let mut world = JoltWorld::create().unwrap();
        world.configure_terrain(Some(jolt)).unwrap();
        let local_origin = Vec3::new(
            packed[t::HDR_ORIGIN_X] as f64,
            packed[t::HDR_ORIGIN_Y] as f64,
            packed[t::HDR_ORIGIN_Z] as f64,
        );
        let east = Vec3::new(
            packed[t::HDR_EAST_X] as f64,
            packed[t::HDR_EAST_Y] as f64,
            packed[t::HDR_EAST_Z] as f64,
        );
        let south = Vec3::new(
            packed[t::HDR_SOUTH_X] as f64,
            packed[t::HDR_SOUTH_Y] as f64,
            packed[t::HDR_SOUTH_Z] as f64,
        );
        let up = Vec3::new(
            packed[t::HDR_UP_X] as f64,
            packed[t::HDR_UP_Y] as f64,
            packed[t::HDR_UP_Z] as f64,
        );
        for (i, &y) in patch.heights.iter().enumerate() {
            let x = patch.min_x + (i % 9) as f64 * patch.spacing;
            let z = patch.min_z + (i / 9) as f64 * patch.spacing;
            let local = local_origin
                .add(east.scale(x))
                .add(south.scale(z))
                .add(up.scale(f64::from(y) + 0.12));
            let world_probe = render_origin.add(local);
            let (gpu_gap, _) = ground_clearance(&packed, local).unwrap();
            let (jolt_gap, _) = world
                .terrain_support(
                    Vec3f64::new(world_probe.x, world_probe.y, world_probe.z),
                    0.0,
                )
                .unwrap();
            assert!(
                (gpu_gap - jolt_gap).abs() < 0.004,
                "vertex {i}: gpu={gpu_gap} jolt={jolt_gap}"
            );
        }
    }

    #[cfg(feature = "native-jolt")]
    #[test]
    fn rebased_etopo_packet_preserves_jolt_support_offsets() {
        use crate::physics::{
            etopo_contact::{build_etopo_contact_patch, pack_contact_patch},
            jolt::{JoltWorld, Vec3f64},
        };
        use crate::world::default_relief::load_default_relief;
        let field = load_default_relief(6_371_000.0).unwrap();
        let center = Vec3f64::new(4e11, -3e11, 2e11);
        let focus = center.add(Vec3f64::new(0.0, field.body_radius(), 0.0));
        let patch = build_etopo_contact_patch(&field, center, focus, 4, 64.0).unwrap();
        let anchor = Vec3::new(patch.origin.x, patch.origin.y, patch.origin.z);
        let packed = pack_contact_patch(&patch, patch.origin).unwrap();
        let origin = terrain_origins(&packed).unwrap().into_iter().next().unwrap();
        let shift = [1200.0, -800.0, 400.0];
        let rebased = rebase(origin, shift).unwrap();
        let mut shifted = packed.clone();
        shifted[t::HDR_ORIGIN_X..t::HDR_ORIGIN_Z + 1].copy_from_slice(&rebased);
        // The packet moves by old_anchor - new_anchor in local coordinates.
        let rebased_anchor = anchor.sub(Vec3::new(shift[0], shift[1], shift[2]));
        let before = jolt_heightfield(&packed, anchor).unwrap();
        let after = jolt_heightfield(&shifted, rebased_anchor).unwrap();
        assert_eq!(before.heights, after.heights);
        assert!(before.origin.sub(after.origin).length() < 1e-3);
        let probe = before.origin.add(Vec3f64::from_array(before.up).scale(0.2));
        let mut first = JoltWorld::create().unwrap();
        first.configure_terrain(Some(before)).unwrap();
        let mut second = JoltWorld::create().unwrap();
        second.configure_terrain(Some(after)).unwrap();
        let jolt_gap = first.terrain_support(probe, 0.0).unwrap().0;
        assert!((second.terrain_support(probe, 0.0).unwrap().0 - jolt_gap).abs() < 1e-6);
        let local = Vec3::new(
            probe.x - rebased_anchor.x,
            probe.y - rebased_anchor.y,
            probe.z - rebased_anchor.z,
        );
        let (gpu_gap, _) = ground_clearance(&shifted, local).unwrap();
        assert!((jolt_gap - 0.2).abs() < 0.01 && (gpu_gap - jolt_gap).abs() < 0.01);
    }
}
