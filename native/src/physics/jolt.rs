//! Owning native Jolt world adapter (feature `native-jolt`).
//!
//! Binding: crates.io `joltc-sys = 0.3.1+Jolt-5.0.0` (SecondHalfGames/jolt-rust,
//! Jolt Physics 5.0.0 via JoltC). Used by the ordinary native game host.
//!
//! World positions stay f64; Jolt sees only local floats after `world - anchor`.
//! `joltc-sys` 0.3.1 has no `SetGravity`. Lab uses default `(0, -9.81, 0)` scaled
//! per-body via `GravityFactor`. Earth uses `GravityFactor = 0` plus per-step
//! `AddForce = mass * inverse-square accel` from f64 world − planet center.
//! Near-surface contact owns a local tangent ground box (ROLE_GROUND); omitted
//! above `PLANET_GROUND_ALT_MAX` or inside configured terrain's horizontal
//! coverage. Terrain is a static ground mesh, never a water-surface collider.
//! Orbit hollow-tube contacts use bounded MeshShape patches from
//! `air_physics::orbital_shell` (ROLE_RING); patches refresh independently of
//! authored statics and are excluded from authored role counts.
//!
//! Rebuild ownership: only `scene_revision` (or first init) rebuilds from authored
//! descriptors. Automatic rebase anchors from the live Jolt sphere pose, not
//! authored `spheres[i].center`. Flat keeps `REBASE_LIMIT` 180 m; radial uses
//! `RADIAL_REBASE_LIMIT` 100 m so tangent curvature error ≤ 1 mm at Earth radius.

#![allow(non_snake_case)]

use std::ffi::{c_uint, c_void, CStr};
use std::ptr;
use std::sync::Once;

use joltc_sys::*;

use super::ring_shell;

#[path = "rocket_contacts.rs"]
pub mod rocket_contacts;
#[path = "rocket_pad.rs"]
pub mod rocket_pad;

pub const BINDING_CRATE: &str = "joltc-sys";
pub const BINDING_VERSION: &str = "0.3.1+Jolt-5.0.0";
pub const JOLT_PHYSICS_VERSION: &str = "5.0.0";
/// Flat lab/default automatic rebase distance (unchanged contract).
pub const REBASE_LIMIT: f64 = 180.0;
/// Radial mode rebase + tangent refresh; keeps plane curvature ≤ ~1 mm at Earth R.
pub const RADIAL_REBASE_LIMIT: f64 = 100.0;
pub const DEFAULT_CONVEX_RADIUS: f32 = 0.05;
/// Omit owned planet-tangent ground above this altitude (never at ~200 km orbit).
pub const PLANET_GROUND_ALT_MAX: f64 = 1_000.0;
pub const GROUND_EXTENT: f32 = 400.0;
pub const GROUND_HALF_THICK: f32 = 0.5;
pub const ROLE_PLAYER: u64 = 1;
pub const ROLE_DYNAMIC: u64 = 2;
pub const ROLE_GROUND: u64 = 3;
pub const ROLE_STATIC_WALL: u64 = 4;
pub const ROLE_RING: u64 = 5;
/// Default `inMaxBodies` for lab/orbit-scale scenes that fit under this bound.
pub const DEFAULT_MAX_BODIES: u32 = 1024;
/// Hard allocation limit for the currently authored native scenes.
const MAX_AUTHORED_BODY_CAPACITY: u32 = 8192;
/// Ring MeshShape patches reserved when a hollow shell is configured.
pub const RING_STATIC_CHUNK_RESERVE: usize = 4;
/// Extra slots for rebuild/rebase churn once the authored demand exceeds the default.
pub const DESIGN_BODY_HEADROOM: usize = 8;
const JOLT_DEFAULT_G: f32 = 9.81;

/// Checked per-scene body demand for `JPC_PhysicsSystem_Init`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct JoltCapacityBudget {
    pub authored_boxes: usize,
    pub spheres: usize,
    pub support_terrain: usize,
    pub ring_static_chunks: usize,
    pub design_headroom: usize,
}

impl JoltCapacityBudget {
    pub fn total_bodies(self) -> usize {
        self.authored_boxes
            .saturating_add(self.spheres)
            .saturating_add(self.support_terrain)
            .saturating_add(self.ring_static_chunks)
            .saturating_add(self.design_headroom)
    }

    /// Small scenes keep [`DEFAULT_MAX_BODIES`]; larger authored sets raise a bounded ceiling.
    pub fn max_bodies(self) -> u32 {
        u32::try_from(self.total_bodies())
            .unwrap_or(u32::MAX)
            .max(DEFAULT_MAX_BODIES)
    }
}

const OL_NON_MOVING: JPC_ObjectLayer = 0;
const OL_MOVING: JPC_ObjectLayer = 1;
const BPL_NON_MOVING: JPC_BroadPhaseLayer = 0;
const BPL_MOVING: JPC_BroadPhaseLayer = 1;
const BPL_COUNT: JPC_BroadPhaseLayer = 2;

static GLOBAL_INIT: Once = Once::new();
unsafe extern "C" {
    fn air_jolt_player_contacts_create(physics: *mut c_void) -> *mut c_void;
    fn air_jolt_player_contacts_destroy(physics: *mut c_void, listener: *mut c_void);
    fn air_jolt_player_penetration_slop(
        physics: *mut c_void,
        value: f32,
        readback: *mut f32,
    ) -> i32;
    fn air_jolt_player_set_ccd(physics: *mut c_void, threshold: f32, max_penetration: f32) -> i32;
    /// Typed MeshShape cook (joltc-sys omits MeshShape). Shape is AddRef'd once.
    fn air_jolt_mesh_shape_create(
        positions_xyz: *const f32,
        vertex_count: u32,
        indices: *const u32,
        index_count: u32,
        out_shape: *mut *mut JPC_Shape,
    ) -> i32;
}

fn ensure_global_init() {
    GLOBAL_INIT.call_once(|| unsafe {
        JPC_RegisterDefaultAllocator();
        JPC_FactoryInit();
        JPC_RegisterTypes();
    });
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Vec3f64 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

impl Vec3f64 {
    pub const fn new(x: f64, y: f64, z: f64) -> Self {
        Self { x, y, z }
    }

    pub fn to_array(self) -> [f64; 3] {
        [self.x, self.y, self.z]
    }

    pub fn from_array(a: [f64; 3]) -> Self {
        Self::new(a[0], a[1], a[2])
    }

    pub fn sub(self, o: Self) -> Self {
        Self::new(self.x - o.x, self.y - o.y, self.z - o.z)
    }

    pub fn add(self, o: Self) -> Self {
        Self::new(self.x + o.x, self.y + o.y, self.z + o.z)
    }

    pub fn scale(self, s: f64) -> Self {
        Self::new(self.x * s, self.y * s, self.z * s)
    }

    pub fn dot(self, o: Self) -> f64 {
        self.x * o.x + self.y * o.y + self.z * o.z
    }

    pub fn length(self) -> f64 {
        self.dot(self).sqrt()
    }

    pub fn normalized(self) -> Self {
        let len = self.length();
        if len > 1e-12 {
            self.scale(1.0 / len)
        } else {
            Self::new(0.0, 1.0, 0.0)
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct OrientedBoxDesc {
    pub center: Vec3f64,
    pub axis_x: [f64; 3],
    pub axis_y: [f64; 3],
    pub axis_z: [f64; 3],
    pub half: [f32; 3],
    pub friction: f32,
    pub restitution: f32,
    pub convex_radius: Option<f32>,
}

#[derive(Clone, Copy, Debug)]
pub struct SphereDesc {
    pub center: Vec3f64,
    pub velocity: [f32; 3],
    pub radius: f32,
    pub mass: f32,
    pub friction: f32,
    pub restitution: f32,
}

/// Lab: Jolt −Y via GravityFactor. Earth: zero factor + radial AddForce.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum GravityMode {
    #[default]
    FlatY,
    Radial,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct PlanetBodyDesc {
    pub center: Vec3f64,
    pub radius: f64,
}

/// Pure east/up/south regular lattice; heights are row-major (z rows, x columns).
#[derive(Clone, Debug)]
pub struct TerrainHeightfieldDesc {
    pub origin: Vec3f64,
    pub east: [f64; 3],
    pub up: [f64; 3],
    pub south: [f64; 3],
    pub cells: usize,
    pub spacing: f64,
    pub min_x: f64,
    pub min_z: f64,
    pub heights: Vec<f32>,
}

impl TerrainHeightfieldDesc {
    pub(crate) fn validate(&self) -> Result<(), String> {
        let basis = [self.east, self.up, self.south].map(Vec3f64::from_array);
        if !self.origin.to_array().iter().all(|v| v.is_finite())
            || !(1..=512).contains(&self.cells)
            || !self.spacing.is_finite()
            || self.spacing <= 0.0
            || self.heights.len() != (self.cells + 1).pow(2)
            || self
                .heights
                .iter()
                .any(|h| !h.is_finite() || h.abs() > 100_000.0)
        {
            return Err("invalid TerrainHeightfieldDesc dimensions/origin/heights".into());
        }
        // Match the shared grid's 4096m regional footprint budget.
        let width = self.cells as f64 * self.spacing;
        if !width.is_finite()
            || width <= 0.0
            || [
                self.min_x,
                self.min_z,
                self.min_x + width,
                self.min_z + width,
            ]
            .iter()
            .any(|v| !v.is_finite() || v.abs() > 4096.0)
        {
            return Err("terrain footprint exceeds regional extent budget".into());
        }
        for i in 0..3 {
            if !basis[i].to_array().iter().all(|v| v.is_finite()) {
                return Err("nonfinite terrain basis".into());
            }
            for j in 0..=i {
                // Shared render packets carry f32 axes; preserve those exact axes
                // rather than renormalizing collision away from rendered geometry.
                if (basis[i].dot(basis[j]) - if i == j { 1.0 } else { 0.0 }).abs() > 1e-6 {
                    return Err("terrain basis must be orthonormal".into());
                }
            }
        }
        let [e, u, s] = basis;
        let cross = Vec3f64::new(
            e.y * u.z - e.z * u.y,
            e.z * u.x - e.x * u.z,
            e.x * u.y - e.y * u.x,
        );
        if cross.dot(s) < 1.0 - 1e-6 {
            return Err("terrain basis must be right-handed".into());
        }
        Ok(())
    }

    fn cell(&self, position: Vec3f64) -> Option<(usize, usize, f64, f64, f64)> {
        let p = position.sub(self.origin);
        let x = p.dot(Vec3f64::from_array(self.east));
        let z = p.dot(Vec3f64::from_array(self.south));
        let y = p.dot(Vec3f64::from_array(self.up));
        let width = self.cells as f64 * self.spacing;
        if !position.to_array().iter().all(|v| v.is_finite())
            || ![x, y, z].iter().all(|v| v.is_finite())
            || x < self.min_x
            || x > self.min_x + width
            || z < self.min_z
            || z > self.min_z + width
        {
            return None;
        }
        let u = (x - self.min_x) / self.spacing;
        let v = (z - self.min_z) / self.spacing;
        let i = (u.floor() as usize).min(self.cells - 1);
        let j = (v.floor() as usize).min(self.cells - 1);
        Some((i, j, u - i as f64, v - j as f64, y))
    }

    fn support(&self, position: Vec3f64, radius: f64) -> Option<(f64, Vec3f64)> {
        if !radius.is_finite() || radius < 0.0 {
            return None;
        }
        let (i, j, u, v, y) = self.cell(position)?;
        let a = j * (self.cells + 1) + i;
        let [h00, h10, h01, h11] =
            [a, a + 1, a + self.cells + 1, a + self.cells + 2].map(|k| self.heights[k] as f64);
        let (h, dx, dz) = if u + v <= 1.0 {
            (
                (1.0 - u - v) * h00 + u * h10 + v * h01,
                (h10 - h00) / self.spacing,
                (h01 - h00) / self.spacing,
            )
        } else {
            (
                (1.0 - v) * h10 + (u + v - 1.0) * h11 + (1.0 - u) * h01,
                (h11 - h01) / self.spacing,
                (h11 - h10) / self.spacing,
            )
        };
        let n = Vec3f64::from_array(self.up)
            .sub(Vec3f64::from_array(self.east).scale(dx))
            .sub(Vec3f64::from_array(self.south).scale(dz));
        let length = n.length();
        // Signed sphere-to-triangle-plane gap, not vertical foot clearance.
        Some(((y - h) / length - radius, n.scale(1.0 / length)))
    }

    fn mesh(&self, anchor: Vec3f64) -> (Vec<f32>, Vec<u32>) {
        let count = self.cells + 1;
        let mut positions = Vec::with_capacity(count * count * 3);
        let offset = self.origin.sub(anchor);
        for j in 0..count {
            for i in 0..count {
                let p = offset
                    .add(Vec3f64::from_array(self.east).scale(self.min_x + i as f64 * self.spacing))
                    .add(Vec3f64::from_array(self.up).scale(self.heights[j * count + i] as f64))
                    .add(
                        Vec3f64::from_array(self.south).scale(self.min_z + j as f64 * self.spacing),
                    );
                positions.extend(p.to_array().map(|v| v as f32));
            }
        }
        let mut indices = Vec::with_capacity(self.cells * self.cells * 6);
        for j in 0..self.cells {
            for i in 0..self.cells {
                let a = (j * count + i) as u32;
                let c = a + count as u32;
                // height-grid.js pairs, with its upward-winding swap applied.
                indices.extend([a, c, a + 1, a + 1, c, c + 1]);
            }
        }
        (positions, indices)
    }
}

/// Shared exported orbital ring (hollow interior). Tessellated locally; not a
/// capsule / solid torus / cylinder substitute.
#[derive(Clone, Copy, Debug)]
pub struct RingShellDesc {
    pub center: Vec3f64,
    pub major_radius: f64,
    pub tube_radius: f64,
}

#[derive(Clone, Debug, Default)]
pub struct SceneDesc {
    pub boxes: Vec<OrientedBoxDesc>,
    pub spheres: Vec<SphereDesc>,
    /// Lab: magnitude along −Y. Radial: surface gravity magnitude.
    /// `0` disables gravity in both modes.
    pub gravity: f32,
    pub scene_revision: u64,
}

#[derive(Clone, Copy, Debug)]
pub struct SphereState {
    pub position: Vec3f64,
    pub velocity: [f32; 3],
}

#[derive(Clone, Debug, Default)]
pub struct StepStats {
    pub rebuilt: bool,
    pub rebased: bool,
    pub rebuild_count: u64,
    pub static_count: usize,
    pub dynamic_count: usize,
}

#[derive(Clone, Copy, Debug)]
pub struct ObbSeparation {
    pub signed_distance: f64,
    pub normal: Vec3f64,
    pub local: Vec3f64,
    pub within_finite_extent: bool,
}

#[derive(Clone, Copy, Debug)]
enum BodyShape {
    Box,
    Sphere {
        radius: f32,
    },
    /// Local hollow-shell patch. `patch_id` from `ring_shell::patch_stable_id`.
    RingShell {
        patch_id: i64,
    },
    PlanetGround,
    Terrain,
}

type RingPatchState = ring_shell::PatchRange;

#[derive(Clone, Copy, Debug)]
struct ActiveRingPatch {
    id: i64,
    range: RingPatchState,
}

struct BodySlot {
    id: JPC_BodyID,
    shape: BodyShape,
    mass: f32,
}

/// Owns one Jolt `PhysicsSystem` plus filters / allocators. Not the game default.
pub struct JoltWorld {
    contact_listener: *mut c_void,
    player_index: Option<usize>,
    /// Authored box roles only (excludes generated ground, terrain and ring).
    static_roles: Vec<u64>,
    physics: *mut JPC_PhysicsSystem,
    body_interface: *mut JPC_BodyInterface,
    temp_allocator: *mut JPC_TempAllocatorImpl,
    job_system: *mut JPC_JobSystemThreadPool,
    broad_phase_layer_interface: *mut JPC_BroadPhaseLayerInterface,
    object_vs_broad_phase: *mut JPC_ObjectVsBroadPhaseLayerFilter,
    object_layer_pair: *mut JPC_ObjectLayerPairFilter,
    max_bodies: u32,
    anchor: Vec3f64,
    gravity: f32,
    gravity_mode: GravityMode,
    planet: Option<PlanetBodyDesc>,
    planet_ground_included: bool,
    planet_ground: Option<OrientedBoxDesc>,
    terrain: Option<TerrainHeightfieldDesc>,
    ring: Option<RingShellDesc>,
    ring_patches: Vec<ActiveRingPatch>,
    ring_angle: f64,
    ring_static_count: usize,
    ring_rebuild_count: u64,
    scene_revision: Option<u64>,
    static_bodies: Vec<BodySlot>,
    dynamic_bodies: Vec<BodySlot>,
    rebuild_count: u64,
    static_rebuild_count: u64,
    dynamic_rebuild_count: u64,
}

unsafe impl Send for JoltWorld {}

impl JoltWorld {
    pub fn create() -> Result<Self, String> {
        Self::create_with_capacity(DEFAULT_MAX_BODIES)
    }

    pub fn create_with_capacity(max_bodies: u32) -> Result<Self, String> {
        if !(1..=MAX_AUTHORED_BODY_CAPACITY).contains(&max_bodies) {
            return Err(format!("Jolt max_bodies must be in 1..={MAX_AUTHORED_BODY_CAPACITY}"));
        }
        ensure_global_init();
        unsafe {
            let temp_allocator = JPC_TempAllocatorImpl_new(10 * 1024 * 1024);
            if temp_allocator.is_null() {
                return Err("JPC_TempAllocatorImpl_new failed".into());
            }
            let job_system = JPC_JobSystemThreadPool_new2(
                JPC_MAX_PHYSICS_JOBS as c_uint,
                JPC_MAX_PHYSICS_BARRIERS as c_uint,
            );
            if job_system.is_null() {
                JPC_TempAllocatorImpl_delete(temp_allocator);
                return Err("JPC_JobSystemThreadPool_new2 failed".into());
            }
            let broad_phase_layer_interface =
                JPC_BroadPhaseLayerInterface_new(ptr::null(), BPL_FNS);
            let object_vs_broad_phase =
                JPC_ObjectVsBroadPhaseLayerFilter_new(ptr::null_mut(), OVB_FNS);
            let object_layer_pair = JPC_ObjectLayerPairFilter_new(ptr::null_mut(), OVO_FNS);
            if broad_phase_layer_interface.is_null()
                || object_vs_broad_phase.is_null()
                || object_layer_pair.is_null()
            {
                if !object_layer_pair.is_null() {
                    JPC_ObjectLayerPairFilter_delete(object_layer_pair);
                }
                if !object_vs_broad_phase.is_null() {
                    JPC_ObjectVsBroadPhaseLayerFilter_delete(object_vs_broad_phase);
                }
                if !broad_phase_layer_interface.is_null() {
                    JPC_BroadPhaseLayerInterface_delete(broad_phase_layer_interface);
                }
                JPC_JobSystemThreadPool_delete(job_system);
                JPC_TempAllocatorImpl_delete(temp_allocator);
                return Err("Jolt filter allocation failed".into());
            }
            let physics = JPC_PhysicsSystem_new();
            if physics.is_null() {
                JPC_ObjectLayerPairFilter_delete(object_layer_pair);
                JPC_ObjectVsBroadPhaseLayerFilter_delete(object_vs_broad_phase);
                JPC_BroadPhaseLayerInterface_delete(broad_phase_layer_interface);
                JPC_JobSystemThreadPool_delete(job_system);
                JPC_TempAllocatorImpl_delete(temp_allocator);
                return Err("JPC_PhysicsSystem_new failed".into());
            }
            JPC_PhysicsSystem_Init(
                physics,
                max_bodies,
                0,
                max_bodies,
                max_bodies,
                broad_phase_layer_interface,
                object_vs_broad_phase,
                object_layer_pair,
            );
            let body_interface = JPC_PhysicsSystem_GetBodyInterface(physics);
            if body_interface.is_null() {
                JPC_PhysicsSystem_delete(physics);
                JPC_ObjectLayerPairFilter_delete(object_layer_pair);
                JPC_ObjectVsBroadPhaseLayerFilter_delete(object_vs_broad_phase);
                JPC_BroadPhaseLayerInterface_delete(broad_phase_layer_interface);
                JPC_JobSystemThreadPool_delete(job_system);
                JPC_TempAllocatorImpl_delete(temp_allocator);
                return Err("JPC_PhysicsSystem_GetBodyInterface failed".into());
            }
            let mut world = Self {
                contact_listener: ptr::null_mut(),
                player_index: None,
                static_roles: Vec::new(),
                physics,
                body_interface,
                temp_allocator,
                job_system,
                broad_phase_layer_interface,
                object_vs_broad_phase,
                object_layer_pair,
                max_bodies,
                anchor: Vec3f64::default(),
                gravity: JOLT_DEFAULT_G,
                gravity_mode: GravityMode::FlatY,
                planet: None,
                planet_ground_included: false,
                planet_ground: None,
                terrain: None,
                ring: None,
                ring_patches: Vec::new(),
                ring_angle: 0.0,
                ring_static_count: 0,
                ring_rebuild_count: 0,
                scene_revision: None,
                static_bodies: Vec::new(),
                dynamic_bodies: Vec::new(),
                rebuild_count: 0,
                static_rebuild_count: 0,
                dynamic_rebuild_count: 0,
            };
            let mut readback = 0.;
            if air_jolt_player_penetration_slop(physics.cast(), 0.001, &mut readback) != 0 {
                return Err("Jolt penetration slop typed readback failed".into());
            }
            // Fractional inner-radius CCD (not meters); thin shell walls need cast.
            if air_jolt_player_set_ccd(physics.cast(), 0.05, 0.001) != 0 {
                return Err("Jolt CCD typed settings readback failed".into());
            }
            world.contact_listener = air_jolt_player_contacts_create(physics.cast());
            if world.contact_listener.is_null() {
                return Err("Jolt player contact listener allocation failed".into());
            }
            Ok(world)
        }
    }

    pub fn anchor(&self) -> Vec3f64 {
        self.anchor
    }

    pub fn rebuild_count(&self) -> u64 {
        self.rebuild_count
    }

    pub fn static_rebuild_count(&self) -> u64 {
        self.static_rebuild_count
    }

    pub fn dynamic_rebuild_count(&self) -> u64 {
        self.dynamic_rebuild_count
    }

    pub fn ring_rebuild_count(&self) -> u64 {
        self.ring_rebuild_count
    }

    pub fn sphere_count(&self) -> usize {
        self.dynamic_bodies.len()
    }

    pub fn ring(&self) -> Option<RingShellDesc> {
        self.ring
    }

    /// Classification-only tube support: `signed_gap` > 0 interior clearance,
    /// < 0 penetration; normal points from wall toward tube centerline.
    pub fn ring_support(
        &self,
        position: Vec3f64,
        radius: f64,
    ) -> Option<(f64 /* signed_gap */, Vec3f64 /* inward_normal */)> {
        let ring = self.ring?;
        if !(radius.is_finite() && radius >= 0.0) {
            return None;
        }
        let cl = ring_centerline(ring, position);
        let offset = position.sub(cl);
        let dist = offset.length();
        let inward = if dist > 1e-10 {
            offset.scale(-1.0 / dist)
        } else {
            ring_interior_normal(ring, position)
        };
        Some((ring.tube_radius - dist - radius, inward))
    }

    pub fn ring_patch_range(&self) -> Option<(i64, i64)> {
        let mut it = self.ring_patches.iter();
        let first = it.next()?;
        let mut i0 = first.range.i0;
        let mut i1 = first.range.i1;
        for p in it {
            i0 = i0.min(p.range.i0);
            i1 = i1.max(p.range.i1);
        }
        Some((i0, i1))
    }

    pub fn ring_patch_count(&self) -> usize {
        self.ring_patches.len()
    }

    pub fn scene_revision(&self) -> Option<u64> {
        self.scene_revision
    }

    pub fn gravity_mode(&self) -> GravityMode {
        self.gravity_mode
    }

    pub fn planet(&self) -> Option<PlanetBodyDesc> {
        self.planet
    }

    pub fn planet_ground_included(&self) -> bool {
        self.planet_ground_included
    }

    pub fn planet_ground_box(&self) -> Option<OrientedBoxDesc> {
        self.planet_ground
    }

    /// Configure static terrain before bodies; None restores analytic-only ground.
    pub fn configure_terrain(
        &mut self,
        terrain: Option<TerrainHeightfieldDesc>,
    ) -> Result<(), String> {
        if !self.static_bodies.is_empty() || !self.dynamic_bodies.is_empty() {
            return Err("Configure terrain before creating scene bodies".into());
        }
        if let Some(t) = &terrain {
            t.validate()?;
        }
        self.terrain = terrain;
        Ok(())
    }

    /// Classification only: signed sphere/triangle-plane gap and upward world normal.
    /// Coverage uses the horizontal center, independent of altitude and radius.
    pub fn terrain_support(&self, position: Vec3f64, radius: f64) -> Option<(f64, Vec3f64)> {
        self.terrain.as_ref()?.support(position, radius)
    }

    fn wants_planet_ground(&self, planet: &PlanetBodyDesc, position: Vec3f64) -> bool {
        !self
            .terrain
            .as_ref()
            .is_some_and(|t| t.cell(position).is_some())
            && should_include_planet_ground(planet, position)
    }

    /// Count of authored static boxes (excludes generated ground and ROLE_RING shell).
    pub fn authored_static_count(&self) -> usize {
        self.static_bodies
            .iter()
            .filter(|b| matches!(b.shape, BodyShape::Box))
            .count()
    }

    pub fn max_bodies(&self) -> u32 {
        self.max_bodies
    }

    /// Earth radial gravity: GravityFactor=0, forces from f64 world − planet center.
    pub fn configure_radial_gravity(
        &mut self,
        planet: PlanetBodyDesc,
        surface_g: f32,
    ) -> Result<(), String> {
        validate_planet_body(&planet)?;
        if !surface_g.is_finite() || surface_g < 0.0 {
            return Err(format!("invalid radial surface_g={surface_g}"));
        }
        if !self.static_bodies.is_empty() || !self.dynamic_bodies.is_empty() {
            return Err("Configure gravity before creating scene bodies".into());
        }
        self.gravity_mode = GravityMode::Radial;
        self.planet = Some(planet);
        self.gravity = surface_g;
        self.apply_gravity_factors();
        Ok(())
    }

    /// Attach / clear hollow torus-shell collision (Orbit). Call before bodies only.
    pub fn configure_ring(&mut self, ring: Option<RingShellDesc>) -> Result<(), String> {
        if !self.static_bodies.is_empty() || !self.dynamic_bodies.is_empty() {
            return Err("Configure ring before creating scene bodies".into());
        }
        if let Some(r) = ring {
            if !r.center.x.is_finite()
                || !r.center.y.is_finite()
                || !r.center.z.is_finite()
                || !(r.major_radius.is_finite() && r.major_radius > 0.0)
                || !(r.tube_radius.is_finite() && r.tube_radius > 0.0)
            {
                return Err("invalid RingShellDesc".into());
            }
        }
        self.ring = ring;
        self.ring_patches.clear();
        self.ring_static_count = 0;
        Ok(())
    }

    /// Explicit scene rebuild. Converts authored world f64 centers to local floats
    /// with the given simulation anchor before creating Jolt bodies.
    pub fn rebuild_scene(&mut self, scene: &SceneDesc, anchor: Vec3f64) -> Result<(), String> {
        self.destroy_bodies();
        self.anchor = anchor;
        self.gravity = if scene.gravity.is_finite() {
            scene.gravity
        } else {
            JOLT_DEFAULT_G
        };
        self.scene_revision = Some(scene.scene_revision);
        self.planet_ground_included = false;
        self.ring_patches.clear();
        self.ring_static_count = 0;
        if self.gravity_mode == GravityMode::Radial {
            if let Some(planet) = self.planet {
                let sample = scene
                    .spheres
                    .get(self.player_index.unwrap_or(0))
                    .map(|s| s.center)
                    .unwrap_or(anchor);
                if self.wants_planet_ground(&planet, sample) {
                    let ground = planet_ground_box(&planet, sample);
                    self.add_static_box_with_role(&ground, ROLE_GROUND, BodyShape::PlanetGround)?;
                    self.planet_ground_included = true;
                    self.planet_ground = Some(ground);
                }
            }
        }
        if self.terrain.is_some() {
            self.add_terrain_mesh()?;
        }
        for b in &scene.boxes {
            self.add_static_box(b)?;
        }
        if let Some(ring) = self.ring {
            let sample = scene.spheres.first().map(|s| s.center).unwrap_or(anchor);
            self.ring_angle = ring_angle(ring, sample);
            let bodies: Vec<ring_shell::RingBodyArc> = scene
                .spheres
                .iter()
                .map(|s| ring_shell::RingBodyArc {
                    angle: unwrap_ring_angle(ring, self.ring_angle, s.center),
                    radius: s.radius as f64,
                    arc_speed: 0.0,
                })
                .collect();
            self.ensure_ring_patches(&bodies, 1.0 / 60.0, true)?;
        }
        for s in &scene.spheres {
            self.add_dynamic_sphere(s)?;
        }
        unsafe {
            JPC_PhysicsSystem_OptimizeBroadPhase(self.physics);
        }
        self.rebuild_count = self.rebuild_count.saturating_add(1);
        self.static_rebuild_count = self.static_rebuild_count.saturating_add(1);
        self.dynamic_rebuild_count = self.dynamic_rebuild_count.saturating_add(1);
        Ok(())
    }

    /// Rebase simulation origin from an explicit world anchor while preserving
    /// live world-space pose/velocity from the current Jolt bodies.
    pub fn rebase(&mut self, scene: &SceneDesc, new_anchor: Vec3f64) -> Result<(), String> {
        let states: Vec<SphereState> = (0..self.dynamic_bodies.len())
            .map(|i| self.sphere_state(i))
            .collect();
        let mut rebuilt = scene.clone();
        if rebuilt.spheres.len() != states.len() {
            // Authored sphere list is not a live teleport API; keep live count.
            rebuilt.spheres.resize_with(states.len(), || SphereDesc {
                center: Vec3f64::default(),
                velocity: [0.0, 0.0, 0.0],
                radius: 0.5,
                mass: 1.0,
                friction: 0.5,
                restitution: 0.0,
            });
        }
        for (i, s) in rebuilt.spheres.iter_mut().enumerate() {
            if let Some(st) = states.get(i) {
                s.center = st.position;
                s.velocity = st.velocity;
            }
        }
        self.rebuild_scene(&rebuilt, new_anchor)
    }

    /// Step without reconstructing the world.
    /// Rebuilds only when `scene_revision` changes (or first init).
    /// Automatic rebase anchors from the live Jolt pose of sphere 0 as the new anchor.
    /// Radial mode refreshes/omits tangent ground at altitude or terrain coverage
    /// crossings (preserves live bodies; no authored spawn reset or mesh recook).
    /// Orbit ring patches refresh only when coverage requires (dynamics preserved).
    pub fn step_scene(
        &mut self,
        scene: &SceneDesc,
        dt: f32,
        collision_steps: i32,
    ) -> Result<StepStats, String> {
        validate_dt(dt)?;
        let mut stats = StepStats {
            rebuilt: false,
            rebased: false,
            rebuild_count: self.rebuild_count,
            static_count: self.static_bodies.len(),
            dynamic_count: self.dynamic_bodies.len(),
        };
        let need_rebuild = self.scene_revision != Some(scene.scene_revision);
        let mut need_rebase = false;
        let mut need_ground_refresh = false;
        let mut need_ring_refresh = false;
        let rebase_limit = match self.gravity_mode {
            GravityMode::FlatY => REBASE_LIMIT,
            GravityMode::Radial => RADIAL_REBASE_LIMIT,
        };
        if !need_rebuild && !self.dynamic_bodies.is_empty() {
            let p = self.sphere_state(self.player_index.unwrap_or(0)).position;
            if p.sub(self.anchor).length() > rebase_limit {
                need_rebase = true;
            }
            if self.gravity_mode == GravityMode::Radial {
                if let Some(planet) = self.planet {
                    let want = self.wants_planet_ground(&planet, p);
                    if want != self.planet_ground_included {
                        need_ground_refresh = true;
                    }
                }
            }
            if let Some(ring) = self.ring {
                self.ring_angle = unwrap_ring_angle(ring, self.ring_angle, p);
                let bodies = self.live_ring_bodies();
                let actives: Vec<_> = self.ring_patches.iter().map(|p| p.range).collect();
                if !ring_shell::all_bodies_covered(ring.major_radius, &actives, &bodies, dt as f64)
                {
                    need_ring_refresh = true;
                }
            }
        }
        if need_rebuild {
            let anchor = scene
                .spheres
                .first()
                .map(|s| s.center)
                .unwrap_or(self.anchor);
            self.rebuild_scene(scene, anchor)?;
            stats.rebuilt = true;
            stats.rebuild_count = self.rebuild_count;
        } else if need_rebase {
            // Authoritative live pose — do not trust authored spheres[0].center.
            let live_anchor = self.sphere_state(self.player_index.unwrap_or(0)).position;
            self.rebase(scene, live_anchor)?;
            stats.rebased = true;
            stats.rebuilt = true;
            stats.rebuild_count = self.rebuild_count;
        } else if need_ground_refresh {
            self.refresh_planet_ground()?;
            stats.rebuilt = true;
            stats.rebuild_count = self.rebuild_count;
        } else if need_ring_refresh {
            let bodies = self.live_ring_bodies();
            self.ensure_ring_patches(&bodies, dt as f64, false)?;
            unsafe {
                JPC_PhysicsSystem_OptimizeBroadPhase(self.physics);
            }
            stats.rebuilt = true;
            stats.rebuild_count = self.rebuild_count;
        } else if (scene.gravity - self.gravity).abs() > 1e-6 {
            self.gravity = scene.gravity;
            self.apply_gravity_factors();
        }
        self.step(dt, collision_steps)?;
        // Reflect crossings in this step's published state without recooking terrain.
        let static_count_before = self.static_rebuild_count;
        self.refresh_planet_ground()?;
        stats.rebuilt |= static_count_before != self.static_rebuild_count;
        stats.static_count = self.static_bodies.len();
        stats.dynamic_count = self.dynamic_bodies.len();
        Ok(stats)
    }

    pub fn step(&mut self, dt: f32, collision_steps: i32) -> Result<(), String> {
        validate_dt(dt)?;
        if self.gravity_mode == GravityMode::Radial {
            self.apply_radial_gravity_forces();
        }
        let steps = collision_steps.max(1);
        unsafe {
            let error = JPC_PhysicsSystem_Update(
                self.physics,
                dt,
                steps,
                self.temp_allocator,
                self.job_system,
            );
            if error != 0 {
                return Err(format!("Jolt update failed: {error}"));
            }
        }
        Ok(())
    }

    pub fn sphere_state(&self, index: usize) -> SphereState {
        assert!(index < self.dynamic_bodies.len());
        unsafe {
            let id = self.dynamic_bodies[index].id;
            let local = JPC_BodyInterface_GetPosition(self.body_interface, id);
            let vel = JPC_BodyInterface_GetLinearVelocity(self.body_interface, id);
            SphereState {
                position: self.anchor.add(Vec3f64::new(
                    local.x as f64,
                    local.y as f64,
                    local.z as f64,
                )),
                velocity: [vel.x, vel.y, vel.z],
            }
        }
    }

    pub fn set_sphere_velocity(&mut self, index: usize, velocity: [f32; 3]) {
        assert!(index < self.dynamic_bodies.len());
        unsafe {
            JPC_BodyInterface_SetLinearVelocity(
                self.body_interface,
                self.dynamic_bodies[index].id,
                vec3(velocity[0], velocity[1], velocity[2]),
            );
            JPC_BodyInterface_ActivateBody(self.body_interface, self.dynamic_bodies[index].id);
        }
    }

    pub fn set_player_index(&mut self, index: usize) -> Result<(), String> {
        if index >= self.dynamic_bodies.len() {
            return Err("Player body outside owned Jolt world".into());
        }
        unsafe {
            if let Some(previous) = self.player_index.filter(|&i| i < self.dynamic_bodies.len()) {
                JPC_BodyInterface_SetUserData(
                    self.body_interface,
                    self.dynamic_bodies[previous].id,
                    ROLE_DYNAMIC,
                );
            }
            JPC_BodyInterface_SetUserData(
                self.body_interface,
                self.dynamic_bodies[index].id,
                ROLE_PLAYER,
            );
        }
        self.player_index = Some(index);
        Ok(())
    }

    /// Assign roles to authored static boxes only. Generated planet ground and
    /// ROLE_RING shell bodies keep creation roles and are excluded from `roles.len()`.
    pub fn set_static_roles(&mut self, roles: &[u64]) -> Result<(), String> {
        let authored_ids: Vec<JPC_BodyID> = self
            .static_bodies
            .iter()
            .filter(|b| matches!(b.shape, BodyShape::Box))
            .map(|b| b.id)
            .collect();
        if roles.len() != authored_ids.len() || roles.iter().any(|r| !matches!(r, 3 | 4 | 5)) {
            return Err("Authored static roles must match owned Jolt bodies".into());
        }
        self.static_roles = roles.to_vec();
        for (id, role) in authored_ids.iter().zip(roles) {
            unsafe {
                JPC_BodyInterface_SetUserData(self.body_interface, *id, *role);
            }
        }
        Ok(())
    }

    fn apply_gravity_factors(&mut self) {
        let factor = match self.gravity_mode {
            GravityMode::FlatY => gravity_factor(self.gravity),
            GravityMode::Radial => 0.0,
        };
        unsafe {
            for slot in &self.dynamic_bodies {
                JPC_BodyInterface_SetGravityFactor(self.body_interface, slot.id, factor);
            }
        }
    }

    /// Inverse-square accel from f64 world − planet center, then mass*g as AddForce.
    fn apply_radial_gravity_forces(&mut self) {
        let Some(planet) = self.planet else {
            return;
        };
        let surface_g = self.gravity as f64;
        if !surface_g.is_finite() || surface_g == 0.0 {
            return;
        }
        let count = self.dynamic_bodies.len();
        for i in 0..count {
            let mass = self.dynamic_bodies[i].mass as f64;
            if !(mass > 0.0) {
                continue;
            }
            let pos = self.sphere_state(i).position;
            let force = radial_gravity_force(planet, surface_g, pos, mass);
            if force.x == 0.0 && force.y == 0.0 && force.z == 0.0 {
                continue;
            }
            unsafe {
                JPC_BodyInterface_AddForce(
                    self.body_interface,
                    self.dynamic_bodies[i].id,
                    vec3(force.x as f32, force.y as f32, force.z as f32),
                );
                JPC_BodyInterface_ActivateBody(self.body_interface, self.dynamic_bodies[i].id);
            }
        }
    }

    fn destroy_bodies(&mut self) {
        unsafe {
            for slot in self.static_bodies.drain(..) {
                JPC_BodyInterface_RemoveBody(self.body_interface, slot.id);
                JPC_BodyInterface_DestroyBody(self.body_interface, slot.id);
            }
            for slot in self.dynamic_bodies.drain(..) {
                JPC_BodyInterface_RemoveBody(self.body_interface, slot.id);
                JPC_BodyInterface_DestroyBody(self.body_interface, slot.id);
            }
        }
        self.planet_ground_included = false;
        self.planet_ground = None;
        self.ring_patches.clear();
        self.ring_static_count = 0;
    }

    fn sphere_radius(&self, index: usize) -> f32 {
        match self.dynamic_bodies.get(index).map(|s| s.shape) {
            Some(BodyShape::Sphere { radius }) => radius,
            _ => 0.5,
        }
    }

    fn live_ring_bodies(&self) -> Vec<ring_shell::RingBodyArc> {
        let Some(ring) = self.ring else {
            return Vec::new();
        };
        (0..self.dynamic_bodies.len())
            .map(|i| {
                let st = self.sphere_state(i);
                let angle = unwrap_ring_angle(ring, self.ring_angle, st.position);
                let tangent = Vec3f64::new(-angle.sin(), 0.0, angle.cos());
                let vel = Vec3f64::new(
                    st.velocity[0] as f64,
                    st.velocity[1] as f64,
                    st.velocity[2] as f64,
                );
                ring_shell::RingBodyArc {
                    angle,
                    radius: self.sphere_radius(i) as f64,
                    arc_speed: vel.dot(tangent),
                }
            })
            .collect()
    }

    /// Incremental hollow-shell patches covering all live arcs. Create next cell
    /// before departure; preserve existing until body volume is safely clear.
    fn ensure_ring_patches(
        &mut self,
        bodies: &[ring_shell::RingBodyArc],
        dt: f64,
        force: bool,
    ) -> Result<(), String> {
        let Some(ring) = self.ring else {
            return Ok(());
        };
        let desired = ring_shell::patch_clusters_for_bodies(ring.major_radius, bodies, dt);
        if !force {
            let active: Vec<_> = self.ring_patches.iter().map(|p| p.range).collect();
            if active == desired {
                return Ok(());
            }
            let active_covers = !active.is_empty()
                && ring_shell::all_bodies_covered(ring.major_radius, &active, bodies, dt);
            let desired_covers =
                ring_shell::all_bodies_covered(ring.major_radius, &desired, bodies, dt);
            if active_covers && !desired_covers {
                return Ok(());
            }
            if active_covers && desired_covers && active == desired {
                return Ok(());
            }
        }

        let desired_with_ids: Vec<(i64, RingPatchState)> = desired
            .iter()
            .map(|r| (ring_shell::patch_stable_id(*r), *r))
            .collect();

        let mut created = 0u64;
        for (id, range) in &desired_with_ids {
            if self
                .ring_patches
                .iter()
                .any(|p| p.id == *id && p.range == *range)
            {
                continue;
            }
            if let Some(pos) = self.ring_patches.iter().position(|p| p.id == *id) {
                let stale = self.ring_patches.remove(pos);
                self.static_bodies.retain(|slot| {
                    let drop =
                        matches!(slot.shape, BodyShape::RingShell { patch_id } if patch_id == stale.id);
                    if drop {
                        unsafe {
                            JPC_BodyInterface_RemoveBody(self.body_interface, slot.id);
                            JPC_BodyInterface_DestroyBody(self.body_interface, slot.id);
                        }
                    }
                    !drop
                });
            }
            self.add_ring_shell_mesh(ring, *range, *id)?;
            self.ring_patches.push(ActiveRingPatch {
                id: *id,
                range: *range,
            });
            created = created.saturating_add(1);
        }

        let desired_id_set: std::collections::BTreeSet<i64> =
            desired_with_ids.iter().map(|(id, _)| *id).collect();
        let mut kept_statics = Vec::with_capacity(self.static_bodies.len());
        for slot in self.static_bodies.drain(..) {
            match slot.shape {
                BodyShape::RingShell { patch_id } if desired_id_set.contains(&patch_id) => {
                    kept_statics.push(slot);
                }
                BodyShape::RingShell { .. } => unsafe {
                    JPC_BodyInterface_RemoveBody(self.body_interface, slot.id);
                    JPC_BodyInterface_DestroyBody(self.body_interface, slot.id);
                },
                _ => kept_statics.push(slot),
            }
        }
        self.static_bodies = kept_statics;
        self.ring_patches.retain(|p| desired_id_set.contains(&p.id));
        self.ring_patches.sort_by_key(|p| p.id);
        self.ring_patches.dedup_by_key(|p| p.id);
        if force || created > 0 {
            self.ring_rebuild_count = self.ring_rebuild_count.saturating_add(1);
            self.static_rebuild_count = self.static_rebuild_count.saturating_add(1);
        }
        self.ring_static_count = self.ring_patches.len();
        Ok(())
    }

    fn refresh_planet_ground(&mut self) -> Result<(), String> {
        if self.gravity_mode != GravityMode::Radial || self.dynamic_bodies.is_empty() {
            return Ok(());
        }
        let Some(planet) = self.planet else {
            return Ok(());
        };
        let position = self.sphere_state(self.player_index.unwrap_or(0)).position;
        let want = self.wants_planet_ground(&planet, position);
        if want == self.planet_ground_included {
            return Ok(());
        }
        if want {
            let ground = planet_ground_box(&planet, position);
            self.add_static_box_with_role(&ground, ROLE_GROUND, BodyShape::PlanetGround)?;
            self.planet_ground = Some(ground);
        } else {
            self.static_bodies.retain(|slot| {
                if matches!(slot.shape, BodyShape::PlanetGround) {
                    unsafe {
                        JPC_BodyInterface_RemoveBody(self.body_interface, slot.id);
                        JPC_BodyInterface_DestroyBody(self.body_interface, slot.id);
                    }
                    false
                } else {
                    true
                }
            });
            self.planet_ground = None;
        }
        self.planet_ground_included = want;
        self.static_rebuild_count = self.static_rebuild_count.saturating_add(1);
        unsafe {
            JPC_PhysicsSystem_OptimizeBroadPhase(self.physics);
        }
        Ok(())
    }

    fn remove_terrain_mesh(&mut self) {
        self.static_bodies.retain(|slot| {
            if matches!(slot.shape, BodyShape::Terrain) {
                unsafe {
                    JPC_BodyInterface_RemoveBody(self.body_interface, slot.id);
                    JPC_BodyInterface_DestroyBody(self.body_interface, slot.id);
                }
                false
            } else {
                true
            }
        });
    }

    /// Swap the static terrain mesh without recooking dynamics or authored statics.
    pub fn replace_terrain_in_place(&mut self, next: TerrainHeightfieldDesc) -> Result<(), String> {
        next.validate()?;
        let current = self.terrain.as_ref().ok_or("no resident terrain to replace")?;
        if self.planet_ground_included {
            return Err("cannot replace terrain while the planet fallback is active".into());
        }
        let slot_index = self.static_bodies.iter().position(|slot| matches!(slot.shape, BodyShape::Terrain))
            .ok_or("terrain collider not resident")?;
        let player_index = self.player_index.ok_or("terrain replacement requires a player")?;
        if player_index >= self.dynamic_bodies.len() {
            return Err("terrain replacement player is not resident".into());
        }
        const CONTACT_MARGIN: f64 = 0.05;
        const PENETRATION_MARGIN: f64 = 0.01;
        for (index, slot) in self.dynamic_bodies.iter().enumerate() {
            let BodyShape::Sphere { radius } = slot.shape else {
                return Err("unsupported dynamic body in terrain replacement".into());
            };
            let center = self.sphere_state(index).position;
            let old_gap = current.support(center, f64::from(radius)).map(|support| support.0);
            let new_gap = next.support(center, f64::from(radius)).map(|support| support.0);
            if index == player_index && (old_gap.is_none() || new_gap.is_none()) {
                return Err("terrain replacement does not cover the current player".into());
            }
            if let Some(old_gap) = old_gap.filter(|gap| *gap <= CONTACT_MARGIN) {
                if !new_gap.is_some_and(|gap| (gap - old_gap).abs() <= CONTACT_MARGIN) {
                    return Err("terrain replacement would displace a supporting contact".into());
                }
            }
            if new_gap.is_some_and(|gap| gap < old_gap.unwrap_or(0.0).min(0.0) - PENETRATION_MARGIN) {
                return Err("terrain replacement would penetrate a live body".into());
            }
        }
        let next_slot = self.create_terrain_body(&next)?;
        let previous_id = self.static_bodies[slot_index].id;
        unsafe {
            JPC_BodyInterface_AddBody(self.body_interface, next_slot.id, JPC_ACTIVATION_DONT_ACTIVATE);
            JPC_BodyInterface_RemoveBody(self.body_interface, previous_id);
            JPC_BodyInterface_DestroyBody(self.body_interface, previous_id);
            JPC_PhysicsSystem_OptimizeBroadPhase(self.physics);
        }
        self.static_bodies[slot_index] = next_slot;
        self.terrain = Some(next);
        self.static_rebuild_count = self.static_rebuild_count.saturating_add(1);
        Ok(())
    }

    fn add_terrain_mesh(&mut self) -> Result<(), String> {
        let slot = self.create_terrain_body(self.terrain.as_ref().unwrap())?;
        unsafe {
            JPC_BodyInterface_AddBody(self.body_interface, slot.id, JPC_ACTIVATION_DONT_ACTIVATE);
        }
        self.static_bodies.push(slot);
        Ok(())
    }

    fn create_terrain_body(&self, terrain: &TerrainHeightfieldDesc) -> Result<BodySlot, String> {
        let (positions, indices) = terrain.mesh(self.anchor);
        if positions.iter().any(|v| !v.is_finite()) {
            return Err("terrain vertices exceed local float range".into());
        }
        let shape = create_mesh_shape(&positions, &indices)?;
        let settings = JPC_BodyCreationSettings {
            Position: rvec3(0.0, 0.0, 0.0),
            Rotation: quat_identity(),
            MotionType: JPC_MOTION_TYPE_STATIC,
            ObjectLayer: OL_NON_MOVING,
            Shape: shape,
            Friction: 0.8,
            Restitution: 0.0,
            UserData: ROLE_GROUND,
            ..Default::default()
        };
        unsafe {
            let body = JPC_BodyInterface_CreateBody(self.body_interface, &settings);
            JPC_Shape_Release(shape);
            if body.is_null() {
                return Err("CreateBody(terrain) failed".into());
            }
            let id = JPC_Body_GetID(body);
            Ok(BodySlot {
                id,
                shape: BodyShape::Terrain,
                mass: 0.0,
            })
        }
    }

    fn add_ring_shell_mesh(
        &mut self,
        ring: RingShellDesc,
        range: RingPatchState,
        patch_id: i64,
    ) -> Result<(), String> {
        let offset = ring.center.sub(self.anchor);
        let mesh = air_physics::orbital_shell::build(
            ring.major_radius,
            ring.tube_radius,
            [offset.x, offset.y, offset.z],
            range.i0,
            range.i1,
        )?;
        let positions: Vec<f32> = mesh.positions.iter().map(|v| *v as f32).collect();
        let shape = create_mesh_shape(&positions, &mesh.indices)?;
        let settings = JPC_BodyCreationSettings {
            Position: rvec3(0.0, 0.0, 0.0),
            Rotation: quat_identity(),
            MotionType: JPC_MOTION_TYPE_STATIC,
            ObjectLayer: OL_NON_MOVING,
            Shape: shape,
            Friction: 0.55,
            Restitution: 0.0,
            UserData: ROLE_RING,
            ..Default::default()
        };
        unsafe {
            let body = JPC_BodyInterface_CreateBody(self.body_interface, &settings);
            if body.is_null() {
                JPC_Shape_Release(shape);
                return Err("CreateBody(ring shell) failed".into());
            }
            let id = JPC_Body_GetID(body);
            JPC_BodyInterface_AddBody(self.body_interface, id, JPC_ACTIVATION_DONT_ACTIVATE);
            JPC_Shape_Release(shape);
            self.static_bodies.push(BodySlot {
                id,
                shape: BodyShape::RingShell { patch_id },
                mass: 0.0,
            });
            self.ring_static_count = self.ring_static_count.saturating_add(1);
        }
        Ok(())
    }

    fn add_static_box(&mut self, desc: &OrientedBoxDesc) -> Result<(), String> {
        let role = self
            .static_roles
            .get(self.authored_static_count())
            .copied()
            .unwrap_or(ROLE_STATIC_WALL);
        self.add_static_box_with_role(desc, role, BodyShape::Box)
    }

    fn add_static_box_with_role(
        &mut self,
        desc: &OrientedBoxDesc,
        role: u64,
        kind: BodyShape,
    ) -> Result<(), String> {
        let local = world_to_local(desc.center, self.anchor);
        let convex = desc
            .convex_radius
            .unwrap_or_else(|| box_convex_radius(desc.half));
        let shape = create_box(&JPC_BoxShapeSettings {
            HalfExtent: vec3(desc.half[0], desc.half[1], desc.half[2]),
            ConvexRadius: convex,
            ..Default::default()
        })?;
        let settings = JPC_BodyCreationSettings {
            Position: rvec3(local[0] as Real, local[1] as Real, local[2] as Real),
            Rotation: axes_to_quat(desc.axis_x, desc.axis_y, desc.axis_z),
            MotionType: JPC_MOTION_TYPE_STATIC,
            UserData: role,
            ObjectLayer: OL_NON_MOVING,
            Shape: shape,
            Friction: desc.friction,
            Restitution: desc.restitution,
            ..Default::default()
        };
        unsafe {
            let body = JPC_BodyInterface_CreateBody(self.body_interface, &settings);
            if body.is_null() {
                JPC_Shape_Release(shape);
                return Err("CreateBody(static box) failed".into());
            }
            let id = JPC_Body_GetID(body);
            JPC_BodyInterface_AddBody(self.body_interface, id, JPC_ACTIVATION_DONT_ACTIVATE);
            JPC_Shape_Release(shape);
            self.static_bodies.push(BodySlot {
                id,
                shape: kind,
                mass: 0.0,
            });
        }
        Ok(())
    }

    fn add_dynamic_sphere(&mut self, desc: &SphereDesc) -> Result<(), String> {
        let local = world_to_local(desc.center, self.anchor);
        let radius = desc.radius.max(1e-3);
        let mass = desc.mass.max(1e-3);
        let volume = (4.0 / 3.0) * std::f32::consts::PI * radius * radius * radius;
        let density = mass / volume.max(1e-8);
        let shape = create_sphere(&JPC_SphereShapeSettings {
            Radius: radius,
            Density: density,
            ..Default::default()
        })?;
        let grav_factor = match self.gravity_mode {
            GravityMode::FlatY => gravity_factor(self.gravity),
            GravityMode::Radial => 0.0,
        };
        let settings = JPC_BodyCreationSettings {
            Position: rvec3(local[0] as Real, local[1] as Real, local[2] as Real),
            Rotation: quat_identity(),
            MotionType: JPC_MOTION_TYPE_DYNAMIC,
            UserData: if self.player_index == Some(self.dynamic_bodies.len()) {
                ROLE_PLAYER
            } else {
                ROLE_DYNAMIC
            },
            ObjectLayer: OL_MOVING,
            Shape: shape,
            Friction: desc.friction,
            Restitution: desc.restitution,
            GravityFactor: grav_factor,
            LinearVelocity: vec3(desc.velocity[0], desc.velocity[1], desc.velocity[2]),
            MotionQuality: JPC_MOTION_QUALITY_LINEAR_CAST,
            ..Default::default()
        };
        unsafe {
            let body = JPC_BodyInterface_CreateBody(self.body_interface, &settings);
            if body.is_null() {
                JPC_Shape_Release(shape);
                return Err("CreateBody(dynamic sphere) failed".into());
            }
            let id = JPC_Body_GetID(body);
            JPC_BodyInterface_AddBody(self.body_interface, id, JPC_ACTIVATION_ACTIVATE);
            JPC_Shape_Release(shape);
            self.dynamic_bodies.push(BodySlot {
                id,
                shape: BodyShape::Sphere { radius },
                mass,
            });
        }
        Ok(())
    }
}

impl Drop for JoltWorld {
    fn drop(&mut self) {
        unsafe {
            air_jolt_player_contacts_destroy(self.physics.cast(), self.contact_listener);
        }
        self.destroy_bodies();
        unsafe {
            if !self.physics.is_null() {
                JPC_PhysicsSystem_delete(self.physics);
                self.physics = ptr::null_mut();
            }
            // body_interface is owned by PhysicsSystem; do not free separately.
            self.body_interface = ptr::null_mut();
            if !self.object_layer_pair.is_null() {
                JPC_ObjectLayerPairFilter_delete(self.object_layer_pair);
                self.object_layer_pair = ptr::null_mut();
            }
            if !self.object_vs_broad_phase.is_null() {
                JPC_ObjectVsBroadPhaseLayerFilter_delete(self.object_vs_broad_phase);
                self.object_vs_broad_phase = ptr::null_mut();
            }
            if !self.broad_phase_layer_interface.is_null() {
                JPC_BroadPhaseLayerInterface_delete(self.broad_phase_layer_interface);
                self.broad_phase_layer_interface = ptr::null_mut();
            }
            if !self.job_system.is_null() {
                JPC_JobSystemThreadPool_delete(self.job_system);
                self.job_system = ptr::null_mut();
            }
            if !self.temp_allocator.is_null() {
                JPC_TempAllocatorImpl_delete(self.temp_allocator);
                self.temp_allocator = ptr::null_mut();
            }
        }
    }
}

/// Subtract simulation anchor in f64, then narrow to f32 for Jolt.
pub fn world_to_local(world: Vec3f64, anchor: Vec3f64) -> [f32; 3] {
    let local = world.sub(anchor);
    [local.x as f32, local.y as f32, local.z as f32]
}

pub fn validate_planet_body(planet: &PlanetBodyDesc) -> Result<(), String> {
    if !planet.center.x.is_finite() || !planet.center.y.is_finite() || !planet.center.z.is_finite()
    {
        return Err("planet center is nonfinite".into());
    }
    if !(planet.radius.is_finite() && planet.radius > 1.0) {
        return Err(format!("invalid planet radius={}", planet.radius));
    }
    Ok(())
}

/// Max radial gap between tangent plane and true sphere at horizontal distance d.
pub fn planet_tangent_error(body_radius: f64, horizontal_distance: f64) -> f64 {
    let r = body_radius;
    if !(r > 0.0) {
        return 0.0;
    }
    let d = horizontal_distance.abs().min(r);
    r - (r * r - d * d).max(0.0).sqrt()
}

pub fn player_altitude(planet: &PlanetBodyDesc, player: Vec3f64) -> f64 {
    player.sub(planet.center).length() - planet.radius
}

pub fn should_include_planet_ground(planet: &PlanetBodyDesc, player: Vec3f64) -> bool {
    if !(planet.radius > 1.0) {
        return false;
    }
    player_altitude(planet, player) < PLANET_GROUND_ALT_MAX
}

pub fn orthonormal_basis(up: Vec3f64) -> (Vec3f64, Vec3f64, Vec3f64) {
    let y = up.normalized();
    let tmp = if y.y.abs() < 0.9 {
        Vec3f64::new(0.0, 1.0, 0.0)
    } else {
        Vec3f64::new(1.0, 0.0, 0.0)
    };
    let x = Vec3f64::new(
        tmp.y * y.z - tmp.z * y.y,
        tmp.z * y.x - tmp.x * y.z,
        tmp.x * y.y - tmp.y * y.x,
    )
    .normalized();
    let z = Vec3f64::new(
        x.y * y.z - x.z * y.y,
        x.z * y.x - x.x * y.z,
        x.x * y.y - x.y * y.x,
    );
    (x, y, z)
}

/// Local tangent-plane ground for near-surface planetary contact ownership.
pub fn planet_ground_box(planet: &PlanetBodyDesc, sample: Vec3f64) -> OrientedBoxDesc {
    let up = sample.sub(planet.center).normalized();
    let (axis_x, axis_y, axis_z) = orthonormal_basis(up);
    let surface = planet.center.add(up.scale(planet.radius));
    let half_thick = GROUND_HALF_THICK as f64;
    OrientedBoxDesc {
        center: surface.sub(up.scale(half_thick)),
        axis_x: axis_x.to_array(),
        axis_y: axis_y.to_array(),
        axis_z: axis_z.to_array(),
        half: [GROUND_EXTENT, GROUND_HALF_THICK, GROUND_EXTENT],
        friction: 0.9,
        restitution: 0.0,
        convex_radius: Some(box_convex_radius([
            GROUND_EXTENT,
            GROUND_HALF_THICK,
            GROUND_EXTENT,
        ])),
    }
}

/// Force = mass * (−up) * g_surface * (R/r)^2. Offset in f64 before narrowing.
pub fn radial_gravity_force(
    planet: PlanetBodyDesc,
    surface_g: f64,
    world_pos: Vec3f64,
    mass: f64,
) -> Vec3f64 {
    if !(surface_g.is_finite() && surface_g != 0.0 && mass > 0.0) {
        return Vec3f64::default();
    }
    let offset = world_pos.sub(planet.center);
    let dist = offset.length().max(1e-4);
    let ratio = planet.radius / dist;
    let g_local = surface_g * ratio * ratio;
    let up = offset.scale(1.0 / dist);
    up.scale(-mass * g_local)
}

/// Signed sphere–OBB separation via closest point on the oriented box.
/// Negative ⇒ center is inside the expanded box surface by |distance|.
pub fn sphere_obb_separation(center: Vec3f64, radius: f64, obb: &OrientedBoxDesc) -> ObbSeparation {
    let ax = Vec3f64::from_array(obb.axis_x).normalized();
    let ay = Vec3f64::from_array(obb.axis_y).normalized();
    let az = Vec3f64::from_array(obb.axis_z).normalized();
    let delta = center.sub(obb.center);
    let local = Vec3f64::new(delta.dot(ax), delta.dot(ay), delta.dot(az));
    let hx = obb.half[0] as f64;
    let hy = obb.half[1] as f64;
    let hz = obb.half[2] as f64;
    let clamped = Vec3f64::new(
        local.x.clamp(-hx, hx),
        local.y.clamp(-hy, hy),
        local.z.clamp(-hz, hz),
    );
    let closest = obb
        .center
        .add(ax.scale(clamped.x))
        .add(ay.scale(clamped.y))
        .add(az.scale(clamped.z));
    let offset = center.sub(closest);
    let dist = offset.length();
    let inside = local.x.abs() <= hx && local.y.abs() <= hy && local.z.abs() <= hz;
    let (normal, signed) = if inside {
        let clearance = [hx - local.x.abs(), hy - local.y.abs(), hz - local.z.abs()];
        let mut axis = 0;
        for i in 1..3 {
            if clearance[i] < clearance[axis] {
                axis = i;
            }
        }
        let coordinate = [local.x, local.y, local.z][axis];
        let sign = if coordinate >= 0.0 { 1.0 } else { -1.0 };
        ([ax, ay, az][axis].scale(sign), -(radius + clearance[axis]))
    } else {
        (offset.scale(1.0 / dist), dist - radius)
    };
    // Finite extent along the wall face (Y/Z for thin-X wall): within half + radius.
    let within_finite_extent = local.y.abs() <= hy + radius && local.z.abs() <= hz + radius;
    ObbSeparation {
        signed_distance: signed,
        normal,
        local,
        within_finite_extent,
    }
}

pub fn box_convex_radius(half: [f32; 3]) -> f32 {
    let min_half = half[0].abs().min(half[1].abs()).min(half[2].abs());
    if !(min_half > 0.0) {
        return 0.0;
    }
    DEFAULT_CONVEX_RADIUS.min(min_half * 0.5)
}

pub fn validate_dt(dt: f32) -> Result<(), String> {
    if !dt.is_finite() || dt <= 0.0 {
        return Err(format!("invalid dt={dt}"));
    }
    Ok(())
}

fn gravity_factor(g: f32) -> f32 {
    if !g.is_finite() || g == 0.0 {
        return 0.0;
    }
    g / JOLT_DEFAULT_G
}

fn quat_identity() -> JPC_Quat {
    JPC_Quat {
        x: 0.0,
        y: 0.0,
        z: 0.0,
        w: 1.0,
    }
}

fn axes_to_quat(axis_x: [f64; 3], axis_y: [f64; 3], axis_z: [f64; 3]) -> JPC_Quat {
    // Columns of the rotation matrix.
    let m00 = axis_x[0] as f32;
    let m10 = axis_x[1] as f32;
    let m20 = axis_x[2] as f32;
    let m01 = axis_y[0] as f32;
    let m11 = axis_y[1] as f32;
    let m21 = axis_y[2] as f32;
    let m02 = axis_z[0] as f32;
    let m12 = axis_z[1] as f32;
    let m22 = axis_z[2] as f32;
    let trace = m00 + m11 + m22;
    if trace > 0.0 {
        let s = (trace + 1.0).sqrt() * 2.0;
        JPC_Quat {
            x: (m21 - m12) / s,
            y: (m02 - m20) / s,
            z: (m10 - m01) / s,
            w: 0.25 * s,
        }
    } else if m00 > m11 && m00 > m22 {
        let s = (1.0 + m00 - m11 - m22).sqrt() * 2.0;
        JPC_Quat {
            x: 0.25 * s,
            y: (m01 + m10) / s,
            z: (m02 + m20) / s,
            w: (m21 - m12) / s,
        }
    } else if m11 > m22 {
        let s = (1.0 + m11 - m00 - m22).sqrt() * 2.0;
        JPC_Quat {
            x: (m01 + m10) / s,
            y: 0.25 * s,
            z: (m12 + m21) / s,
            w: (m02 - m20) / s,
        }
    } else {
        let s = (1.0 + m22 - m00 - m11).sqrt() * 2.0;
        JPC_Quat {
            x: (m02 + m20) / s,
            y: (m12 + m21) / s,
            z: 0.25 * s,
            w: (m10 - m01) / s,
        }
    }
}

impl RingShellDesc {
    pub const MAX_CHORD_ERROR: f64 = ring_shell::MAX_CHORD_ERROR;
    pub const WALL_THICKNESS: f64 = ring_shell::WALL_THICKNESS;
    pub const PATCH_HALF_ARC_M: f64 = ring_shell::PATCH_HALF_ARC_M;
    pub const PATCH_CORE_ARC_M: f64 = ring_shell::PATCH_CORE_ARC_M;
    pub const PATCH_MAX_SPAN_M: f64 = ring_shell::PATCH_MAX_SPAN_M;
    pub const CONVEX_RADIUS: f32 = ring_shell::CONVEX_RADIUS;
    pub const CONTACT_ERROR_BUDGET: f64 = ring_shell::CONTACT_ERROR_BUDGET;

    pub fn tube_segments(self) -> usize {
        ring_shell::tube_segments(self.tube_radius)
    }

    pub fn arc_cell_length(self) -> f64 {
        ring_shell::arc_cell_length(self.major_radius)
    }
}

fn ring_angle(ring: RingShellDesc, position: Vec3f64) -> f64 {
    let p = position.sub(ring.center);
    p.z.atan2(p.x)
}

fn unwrap_ring_angle(ring: RingShellDesc, previous: f64, position: Vec3f64) -> f64 {
    let raw = ring_angle(ring, position);
    let mut delta = raw - previous;
    let two_pi = std::f64::consts::TAU;
    while delta > std::f64::consts::PI {
        delta -= two_pi;
    }
    while delta < -std::f64::consts::PI {
        delta += two_pi;
    }
    previous + delta
}

fn ring_centerline_at_angle(ring: RingShellDesc, angle: f64) -> Vec3f64 {
    ring.center
        .add(Vec3f64::new(angle.cos(), 0.0, angle.sin()).scale(ring.major_radius))
}

fn ring_centerline(ring: RingShellDesc, position: Vec3f64) -> Vec3f64 {
    ring_centerline_at_angle(ring, ring_angle(ring, position))
}

/// Unit normal from wall toward tube centerline (inward).
pub fn ring_interior_normal(ring: RingShellDesc, position: Vec3f64) -> Vec3f64 {
    let cl = ring_centerline(ring, position);
    let offset = position.sub(cl);
    let len = offset.length();
    if len > 1e-10 {
        offset.scale(-1.0 / len)
    } else {
        let radial = cl.sub(ring.center);
        if radial.length() > 1e-10 {
            radial.normalized()
        } else {
            Vec3f64::new(0.0, 1.0, 0.0)
        }
    }
}

pub fn ring_chord_error(radius: f64, segments: usize) -> f64 {
    ring_shell::chord_error(radius, segments)
}

fn tube_dist(ring: RingShellDesc, pos: Vec3f64) -> f64 {
    let cl = ring_centerline(ring, pos);
    pos.sub(cl).length()
}

fn create_mesh_shape(positions: &[f32], indices: &[u32]) -> Result<*mut JPC_Shape, String> {
    let mut shape: *mut JPC_Shape = ptr::null_mut();
    let vertex_count = (positions.len() / 3) as u32;
    let index_count = indices.len() as u32;
    let rc = unsafe {
        air_jolt_mesh_shape_create(
            positions.as_ptr(),
            vertex_count,
            indices.as_ptr(),
            index_count,
            &mut shape,
        )
    };
    if rc != 0 || shape.is_null() {
        return Err(format!("air_jolt_mesh_shape_create failed rc={rc}"));
    }
    Ok(shape)
}

fn create_box(settings: &JPC_BoxShapeSettings) -> Result<*mut JPC_Shape, String> {
    let mut shape: *mut JPC_Shape = ptr::null_mut();
    let mut err: *mut JPC_String = ptr::null_mut();
    unsafe {
        if JPC_BoxShapeSettings_Create(settings, &mut shape, &mut err) {
            Ok(shape)
        } else {
            Err(shape_err(err))
        }
    }
}

fn create_sphere(settings: &JPC_SphereShapeSettings) -> Result<*mut JPC_Shape, String> {
    let mut shape: *mut JPC_Shape = ptr::null_mut();
    let mut err: *mut JPC_String = ptr::null_mut();
    unsafe {
        if JPC_SphereShapeSettings_Create(settings, &mut shape, &mut err) {
            Ok(shape)
        } else {
            Err(shape_err(err))
        }
    }
}

unsafe fn shape_err(err: *mut JPC_String) -> String {
    if err.is_null() {
        return "shape create failed".into();
    }
    let msg = CStr::from_ptr(JPC_String_c_str(err))
        .to_string_lossy()
        .into_owned();
    JPC_String_delete(err);
    msg
}

fn vec3(x: f32, y: f32, z: f32) -> JPC_Vec3 {
    JPC_Vec3 { x, y, z, _w: z }
}

fn rvec3(x: Real, y: Real, z: Real) -> JPC_RVec3 {
    JPC_RVec3 { x, y, z, _w: z }
}

unsafe extern "C" fn bpl_get_num_broad_phase_layers(_this: *const c_void) -> c_uint {
    BPL_COUNT as c_uint
}

unsafe extern "C" fn bpl_get_broad_phase_layer(
    _this: *const c_void,
    layer: JPC_ObjectLayer,
) -> JPC_BroadPhaseLayer {
    match layer {
        OL_NON_MOVING => BPL_NON_MOVING,
        OL_MOVING => BPL_MOVING,
        _ => BPL_MOVING,
    }
}

const BPL_FNS: JPC_BroadPhaseLayerInterfaceFns = JPC_BroadPhaseLayerInterfaceFns {
    GetNumBroadPhaseLayers: Some(bpl_get_num_broad_phase_layers as _),
    GetBroadPhaseLayer: Some(bpl_get_broad_phase_layer as _),
};

unsafe extern "C" fn ovb_should_collide(
    _this: *const c_void,
    layer1: JPC_ObjectLayer,
    layer2: JPC_BroadPhaseLayer,
) -> bool {
    match layer1 {
        OL_NON_MOVING => layer2 == BPL_MOVING,
        OL_MOVING => true,
        _ => false,
    }
}

const OVB_FNS: JPC_ObjectVsBroadPhaseLayerFilterFns = JPC_ObjectVsBroadPhaseLayerFilterFns {
    ShouldCollide: Some(ovb_should_collide as _),
};

unsafe extern "C" fn ovo_should_collide(
    _this: *const c_void,
    layer1: JPC_ObjectLayer,
    layer2: JPC_ObjectLayer,
) -> bool {
    match layer1 {
        OL_NON_MOVING => layer2 == OL_MOVING,
        OL_MOVING => true,
        _ => false,
    }
}

const OVO_FNS: JPC_ObjectLayerPairFilterFns = JPC_ObjectLayerPairFilterFns {
    ShouldCollide: Some(ovo_should_collide as _),
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capacity_budget_keeps_default_for_small_scenes_and_covers_forest_demand() {
        assert!(JoltWorld::create_with_capacity(0).is_err());
        assert!(JoltWorld::create_with_capacity(MAX_AUTHORED_BODY_CAPACITY + 1).is_err());
        let small = JoltCapacityBudget {
            authored_boxes: 32,
            spheres: 4,
            support_terrain: 1,
            ring_static_chunks: RING_STATIC_CHUNK_RESERVE,
            design_headroom: 1,
        };
        assert_eq!(small.max_bodies(), DEFAULT_MAX_BODIES);
        let forest = JoltCapacityBudget {
            authored_boxes: 3264,
            spheres: 1,
            support_terrain: 1,
            ring_static_chunks: 0,
            design_headroom: 1 + DESIGN_BODY_HEADROOM,
        };
        assert_eq!(forest.total_bodies(), 3275);
        assert_eq!(forest.max_bodies(), 3275);
        let mut world = JoltWorld::create_with_capacity(forest.max_bodies()).unwrap();
        assert_eq!(world.max_bodies(), 3275);
        world
            .rebuild_scene(
                &SceneDesc {
                    boxes: vec![OrientedBoxDesc {
                        center: Vec3f64::new(0., 1., 0.),
                        axis_x: [1., 0., 0.],
                        axis_y: [0., 1., 0.],
                        axis_z: [0., 0., 1.],
                        half: [0.2, 1., 0.2],
                        friction: 0.5,
                        restitution: 0.,
                        convex_radius: Some(0.001),
                    }],
                    spheres: vec![SphereDesc {
                        center: Vec3f64::new(0., 2., 0.),
                        velocity: [0.; 3],
                        radius: 0.36,
                        mass: 80.,
                        friction: 0.,
                        restitution: 0.,
                    }],
                    gravity: 9.81,
                    scene_revision: 1,
                },
                Vec3f64::default(),
            )
            .unwrap();
        assert_eq!(world.authored_static_count(), 1);
        assert_eq!(JoltWorld::create().unwrap().max_bodies(), DEFAULT_MAX_BODIES);
    }

    #[test]
    fn real_player_contact_zeroes_bouncy_pairs_and_survives_rebase() {
        let scene = SceneDesc {
            boxes: vec![OrientedBoxDesc {
                center: Vec3f64::new(0., -0.5, 0.),
                axis_x: [1., 0., 0.],
                axis_y: [0., 1., 0.],
                axis_z: [0., 0., 1.],
                half: [5., 0.5, 5.],
                friction: 0.,
                restitution: 1.,
                convex_radius: Some(0.001),
            }],
            spheres: vec![SphereDesc {
                center: Vec3f64::new(0., 2., 0.),
                velocity: [0.; 3],
                radius: 0.36,
                mass: 80.,
                friction: 0.,
                restitution: 0.,
            }],
            gravity: 9.81,
            scene_revision: 1,
        };
        let run = |player: bool| {
            let mut world = JoltWorld::create().unwrap();
            world.rebuild_scene(&scene, Vec3f64::default()).unwrap();
            world.set_static_roles(&[3]).unwrap();
            assert_eq!(
                unsafe {
                    JPC_BodyInterface_GetUserData(world.body_interface, world.static_bodies[0].id)
                },
                3
            );
            if player {
                world.set_player_index(0).unwrap();
            }
            let mut contact = false;
            let mut bounce = 0f32;
            for _ in 0..360 {
                world.step_scene(&scene, 1. / 120., 1).unwrap();
                let state = world.sphere_state(0);
                contact |= state.position.y < 0.5;
                if contact {
                    bounce = bounce.max(state.velocity[1]);
                }
            }
            if player {
                assert!((world.sphere_state(0).position.y - 0.36).abs() < 0.002);
                world.rebase(&scene, Vec3f64::new(200., 0., 0.)).unwrap();
                assert_eq!(
                    unsafe {
                        JPC_BodyInterface_GetUserData(
                            world.body_interface,
                            world.static_bodies[0].id,
                        )
                    },
                    3
                );
                assert_eq!(
                    unsafe {
                        JPC_BodyInterface_GetUserData(
                            world.body_interface,
                            world.dynamic_bodies[0].id,
                        )
                    },
                    1
                );
                world.set_sphere_velocity(0, [0., -3., 0.]);
                for _ in 0..60 {
                    world.step(1. / 120., 1).unwrap();
                    assert!(world.sphere_state(0).velocity[1] < 0.1);
                }
            }
            bounce
        };
        assert!(
            run(false) > 3.,
            "Negative control must bounce with authored restitution1"
        );
        assert!(
            run(true) < 0.1,
            "Player pair override must apply on added/persisted contacts"
        );
    }

    #[test]
    fn world_to_local_subtracts_before_float() {
        // 2^24 is the f32 integer cliff: world+0.75 collapses if cast before subtract.
        let anchor = Vec3f64::new(16_777_216.0, 200_000.0, -1_500_000.0);
        let world = anchor.add(Vec3f64::new(0.75, -0.5, 3.75));
        let local = world_to_local(world, anchor);
        assert!(
            (local[0] - 0.75).abs() < 1e-5,
            "f64-first local.x={}",
            local[0]
        );
        assert!((local[1] + 0.5).abs() < 1e-5);
        assert!((local[2] - 3.75).abs() < 1e-5);
        let naive_x = world.x as f32 - anchor.x as f32;
        assert!(
            (naive_x - 0.75).abs() > 0.2,
            "naive f32-first subtract must lose the 0.75 offset, got {naive_x}"
        );
    }

    #[test]
    fn validate_dt_rejects_non_positive() {
        assert!(validate_dt(1.0 / 60.0).is_ok());
        assert!(validate_dt(0.0).is_err());
        assert!(validate_dt(-0.1).is_err());
        assert!(validate_dt(f32::NAN).is_err());
        assert!(validate_dt(f32::INFINITY).is_err());
    }

    #[test]
    fn sphere_obb_separation_outside_and_inside() {
        let box_desc = OrientedBoxDesc {
            center: Vec3f64::new(0.0, 0.0, 0.0),
            axis_x: [1.0, 0.0, 0.0],
            axis_y: [0.0, 1.0, 0.0],
            axis_z: [0.0, 0.0, 1.0],
            half: [1.0, 1.0, 1.0],
            friction: 0.0,
            restitution: 0.0,
            convex_radius: None,
        };
        let outside = sphere_obb_separation(Vec3f64::new(3.0, 0.0, 0.0), 0.5, &box_desc);
        assert!((outside.signed_distance - 1.5).abs() < 1e-9);
        assert!(outside.normal.x > 0.9);
        let inside = sphere_obb_separation(Vec3f64::new(0.0, 0.0, 0.0), 0.5, &box_desc);
        assert!((inside.signed_distance + 1.5).abs() < 1e-9);
        assert!((inside.normal.length() - 1.0).abs() < 1e-9);
        let mut thin = box_desc;
        thin.half = [0.25, 2.0, 3.0];
        let embedded = sphere_obb_separation(Vec3f64::new(0.0, 0.3, 0.6), 0.5, &thin);
        assert!((embedded.signed_distance + 0.75).abs() < 1e-9);
        assert_eq!(embedded.normal.to_array(), [1.0, 0.0, 0.0]);
    }

    #[test]
    fn box_convex_radius_clamped() {
        assert!((box_convex_radius([2.0, 2.0, 2.0]) - DEFAULT_CONVEX_RADIUS).abs() < 1e-6);
        assert!((box_convex_radius([0.04, 1.0, 1.0]) - 0.02).abs() < 1e-6);
    }

    #[test]
    fn radial_rebase_limit_keeps_curvature_under_1mm() {
        let earth_r = 6_371_000.0;
        let err_100 = planet_tangent_error(earth_r, RADIAL_REBASE_LIMIT);
        assert!(
            err_100 <= 1.0e-3,
            "100m radial rebase curvature={err_100} must be ≤1mm"
        );
        assert_eq!(REBASE_LIMIT, 180.0, "flat 180m contract must not shrink");
        assert!(planet_tangent_error(earth_r, REBASE_LIMIT) > err_100);
    }

    #[test]
    fn configure_radial_gravity_rejects_nonfinite() {
        let mut world = JoltWorld::create().unwrap();
        let ok = PlanetBodyDesc {
            center: Vec3f64::new(1e12, -2e11, 3e11),
            radius: 6_371_000.0,
        };
        assert!(world.configure_radial_gravity(ok, 9.81).is_ok());
        let bad_center = PlanetBodyDesc {
            center: Vec3f64::new(f64::NAN, 0.0, 0.0),
            radius: 6_371_000.0,
        };
        assert!(world.configure_radial_gravity(bad_center, 9.81).is_err());
        let bad_r = PlanetBodyDesc {
            center: Vec3f64::default(),
            radius: 0.0,
        };
        assert!(world.configure_radial_gravity(bad_r, 9.81).is_err());
        assert!(world.configure_radial_gravity(ok, f32::NAN).is_err());
        assert!(world.configure_radial_gravity(ok, -1.0).is_err());
    }

    #[test]
    fn no_planet_ground_at_200km_orbit() {
        let center = Vec3f64::new(1e12, -2e11, 3e11);
        let planet = PlanetBodyDesc {
            center,
            radius: 6_371_000.0,
        };
        let up = Vec3f64::new(0.0, 1.0, 0.0);
        let sample = center.add(up.scale(planet.radius + 200_000.0));
        assert!(!should_include_planet_ground(&planet, sample));
        let ground = planet_ground_box(&planet, center.add(up.scale(planet.radius + 1.0)));
        assert!((ground.half[1] - GROUND_HALF_THICK).abs() < 1e-6);
        let scene = SceneDesc {
            boxes: vec![],
            spheres: vec![SphereDesc {
                center: sample,
                velocity: [0.0; 3],
                radius: 0.36,
                mass: 80.0,
                friction: 0.8,
                restitution: 0.0,
            }],
            gravity: 9.81,
            scene_revision: 1,
        };
        let mut world = JoltWorld::create().unwrap();
        world.configure_radial_gravity(planet, 9.81).unwrap();
        world.rebuild_scene(&scene, sample).unwrap();
        assert!(!world.planet_ground_included());
        assert_eq!(world.static_bodies.len(), 0);
        assert_eq!(world.authored_static_count(), 0);
    }

    /// Rest height gate: sphere center altitude − radius within 8 mm of surface
    /// after settling (document tolerance for coordinator gameplay wiring).
    const RADIAL_REST_HEIGHT_TOL_M: f64 = 0.008;

    fn terrain_fixture() -> TerrainHeightfieldDesc {
        TerrainHeightfieldDesc {
            origin: Vec3f64::new(1e12, 6_371_000.0, -3e11),
            east: [1.0, 0.0, 0.0],
            up: [0.0, 1.0, 0.0],
            south: [0.0, 0.0, 1.0],
            cells: 2,
            spacing: 4.0,
            min_x: -4.0,
            min_z: -4.0,
            heights: vec![-12.0; 9],
        }
    }

    fn terrain_world(x: f64, y: f64, gravity: f32) -> (JoltWorld, SceneDesc) {
        let terrain = terrain_fixture();
        let start = terrain.origin.add(Vec3f64::new(x, y, 0.0));
        let mut world = JoltWorld::create().unwrap();
        world
            .configure_radial_gravity(
                PlanetBodyDesc {
                    center: Vec3f64::new(1e12, 0.0, -3e11),
                    radius: 6_371_000.0,
                },
                gravity,
            )
            .unwrap();
        world.configure_terrain(Some(terrain)).unwrap();
        let scene = SceneDesc {
            boxes: vec![],
            spheres: vec![SphereDesc {
                center: start,
                velocity: [0.0; 3],
                radius: 0.36,
                mass: 80.0,
                friction: 0.8,
                restitution: 0.0,
            }],
            gravity,
            scene_revision: 1,
        };
        world.rebuild_scene(&scene, start).unwrap();
        world.set_player_index(0).unwrap();
        (world, scene)
    }

    #[test]
    fn terrain_validation_and_exact_triangle_support() {
        let mut world = JoltWorld::create().unwrap();
        let good = terrain_fixture();
        for kind in 0..12 {
            let mut bad = good.clone();
            match kind {
                0 => bad.cells = 0,
                1 => bad.cells = 513,
                2 => bad.spacing = 0.0,
                3 => bad.spacing = f64::INFINITY,
                4 => bad.min_x = f64::NAN,
                5 => bad.origin.x = f64::NAN,
                6 => bad.heights[0] = f32::NAN,
                7 => {
                    bad.heights.pop();
                }
                8 => bad.south = [0.0, 0.0, -1.0],
                9 => bad.east = [1.0, 0.1, 0.0],
                10 => bad.up[0] = f64::NAN,
                _ => bad.min_z = 4096.0,
            }
            assert!(
                world.configure_terrain(Some(bad)).is_err(),
                "invalid case {kind}"
            );
        }
        let mut t = good;
        t.cells = 1;
        t.spacing = 2.0;
        t.min_x = 0.0;
        t.min_z = 0.0;
        t.heights = vec![0.0, 2.0, 4.0, 10.0];
        // A tilted right-handed frame proves normals/queries are world-space.
        t.east = [0.8, -0.6, 0.0];
        t.up = [0.6, 0.8, 0.0];
        t.origin = Vec3f64::default();
        world.configure_terrain(Some(t.clone())).unwrap();
        for (x, z, h, dx, dz) in [(0.5, 0.5, 1.5, 1.0, 2.0), (1.5, 1.5, 6.5, 3.0, 4.0)] {
            let normal = Vec3f64::from_array(t.up)
                .sub(Vec3f64::from_array(t.east).scale(dx))
                .sub(Vec3f64::from_array(t.south).scale(dz))
                .normalized();
            let p = Vec3f64::from_array(t.east)
                .scale(x)
                .add(Vec3f64::from_array(t.south).scale(z))
                .add(Vec3f64::from_array(t.up).scale(h));
            let (gap, n) = world.terrain_support(p, 0.0).unwrap();
            assert!(gap.abs() < 1e-12);
            assert!(n.sub(normal).length() < 1e-12);
        }
        assert_eq!(t.mesh(t.origin).1, vec![0, 2, 1, 1, 2, 3]);
        assert!(world
            .terrain_support(Vec3f64::new(f64::NAN, 0.0, 0.0), 0.0)
            .is_none());
        assert!(world.terrain_support(Vec3f64::default(), -1.0).is_none());
        assert!(world.configure_terrain(None).is_ok());
    }

    #[test]
    fn etopo_contact_swap_is_in_place_without_solver_rebase() {
        let (mut world, scene) = terrain_world(2.0, -1.0, 9.81);
        world.set_static_roles(&[]).unwrap();
        for _ in 0..30 {
            world.step_scene(&scene, 1.0 / 120.0, 1).unwrap();
        }
        let anchor_before = world.anchor();
        let body_before = world.static_bodies[0].id;
        let player_before = world.sphere_state(0);
        let support_before = world.terrain_support(player_before.position, 0.36).unwrap();
        let mut alt = terrain_fixture();
        alt.min_x += 8.0;
        assert!(world.replace_terrain_in_place(alt).is_err());
        assert_eq!(world.static_bodies[0].id, body_before);
        assert_eq!(world.terrain_support(player_before.position, 0.36).unwrap().0, support_before.0);
        let mut alt = terrain_fixture();
        alt.min_x += 4.0;
        world.replace_terrain_in_place(alt).unwrap();
        assert_eq!(world.anchor().to_array(), anchor_before.to_array());
    }

    #[test]
    fn replace_terrain_in_place_preserves_dynamic_velocity() {
        let (mut world, scene) = terrain_world(2.0, -1.0, 9.81);
        world.set_static_roles(&[]).unwrap();
        for _ in 0..30 {
            world.step_scene(&scene, 1.0 / 120.0, 1).unwrap();
        }
        let before = world.sphere_state(0);
        let mut alt = terrain_fixture();
        alt.min_x += 4.0;
        alt.heights.iter_mut().for_each(|h| *h += 0.05);
        world.replace_terrain_in_place(alt).unwrap();
        let after = world.sphere_state(0);
        assert!(
            before.velocity.iter().zip(&after.velocity).all(|(a, b)| {
                (f64::from(*a) - f64::from(*b)).abs() < 1e-4
            }),
            "velocity must survive terrain swap"
        );
        assert_eq!(world.dynamic_bodies.len(), 1);
    }

    #[test]
    fn terrain_real_jolt_below_planet_rest_and_rebase() {
        let (mut world, scene) = terrain_world(0.0, -9.0, 9.81);
        assert!(!world.planet_ground_included());
        assert!(world.configure_terrain(None).is_err());
        assert_eq!(world.authored_static_count(), 0);
        world.set_static_roles(&[]).unwrap();
        let terrain_id = world.static_bodies[0].id;
        assert!(matches!(world.static_bodies[0].shape, BodyShape::Terrain));
        assert_eq!(
            unsafe { JPC_BodyInterface_GetUserData(world.body_interface, terrain_id) },
            ROLE_GROUND
        );
        let rebuilds = world.rebuild_count();
        for _ in 0..600 {
            world.step_scene(&scene, 1.0 / 120.0, 1).unwrap();
        }
        let rested = world.sphere_state(0);
        let (gap, n) = world.terrain_support(rested.position, 0.36).unwrap();
        assert!(gap.abs() < 0.008, "terrain rest gap={gap}");
        assert!(n.y > 0.999999);
        assert!(
            rested.position.y < 6_371_000.0 - 11.0,
            "no tangent surface snap"
        );
        assert_eq!(world.rebuild_count(), rebuilds);
        assert_eq!(world.static_bodies[0].id, terrain_id);
        world.set_sphere_velocity(0, [0.2, 0.3, -0.1]);
        let before = world.sphere_state(0);
        world
            .rebase(&scene, before.position.add(Vec3f64::new(60.0, 20.0, -30.0)))
            .unwrap();
        let after = world.sphere_state(0);
        assert!(after.position.sub(before.position).length() < 0.0005);
        assert_eq!(before.velocity, after.velocity);
        assert!(!world.planet_ground_included());
        assert_eq!(world.static_bodies.len(), 1);
        assert_eq!(world.rebuild_count(), rebuilds + 1);
        world.set_sphere_velocity(0, [0.0; 3]);
        for _ in 0..240 {
            world.step_scene(&scene, 1.0 / 120.0, 1).unwrap();
        }
        assert!(
            world
                .terrain_support(world.sphere_state(0).position, 0.36)
                .unwrap()
                .0
                .abs()
                < 0.008
        );
    }

    #[test]
    fn terrain_real_jolt_edge_transitions_preserve_live_bodies() {
        let (mut world, scene) = terrain_world(0.0, 5.0, 0.0);
        let terrain_id = world.static_bodies[0].id;
        let player_id = world.dynamic_bodies[0].id;
        let rebuilds = world.rebuild_count();
        let statics = world.static_rebuild_count();
        world.set_sphere_velocity(0, [6.0, 0.0, 0.0]);
        for _ in 0..120 {
            world.step_scene(&scene, 1.0 / 120.0, 1).unwrap();
        }
        assert!(world.sphere_state(0).position.x - terrain_fixture().origin.x > 4.0);
        assert!(world.planet_ground_included());
        assert!(world
            .terrain_support(world.sphere_state(0).position, 0.36)
            .is_none());
        world.set_sphere_velocity(0, [-6.0, 0.0, 0.0]);
        for _ in 0..120 {
            world.step_scene(&scene, 1.0 / 120.0, 1).unwrap();
        }
        assert!(!world.planet_ground_included());
        assert!(world
            .terrain_support(world.sphere_state(0).position, 0.36)
            .is_some());
        assert_eq!(world.static_bodies[0].id, terrain_id);
        assert_eq!(world.dynamic_bodies[0].id, player_id);
        assert_eq!(world.rebuild_count(), rebuilds);
        assert_eq!(world.static_rebuild_count(), statics + 2);
        assert!((world.sphere_state(0).position.y - scene.spheres[0].center.y).abs() < 1e-6);
        let damped = -6.0 * (1.0_f32 - 0.05 / 120.0).powi(120);
        assert!(
            (world.sphere_state(0).velocity[0] - damped).abs() < 0.0001,
            "edge refresh must retain normal solver damping, not reset velocity"
        );
    }

    #[test]
    fn terrain_real_jolt_outside_fallback_contacts_and_high_altitude_coverage() {
        let (mut world, scene) = terrain_world(6.0, 3.0, 9.81);
        assert!(world.planet_ground_included());
        for _ in 0..600 {
            world.step_scene(&scene, 1.0 / 120.0, 1).unwrap();
        }
        let planet = world.planet().unwrap();
        let gap = player_altitude(&planet, world.sphere_state(0).position) - 0.36;
        assert!(gap.abs() < 0.008, "fallback rest gap={gap}");
        let (mut high, scene) = terrain_world(0.0, 900.0, 0.0);
        assert!(!high.planet_ground_included());
        high.step_scene(&scene, 1.0 / 120.0, 1).unwrap();
        assert!(!high.planet_ground_included());
    }

    #[test]
    fn terrain_real_jolt_rotated_frame_contact() {
        let mut terrain = terrain_fixture();
        terrain.origin = Vec3f64::new(1e12, -3e11, 6_371_000.0);
        terrain.up = [0.0, 0.0, 1.0];
        terrain.south = [0.0, -1.0, 0.0];
        let start = terrain.origin.add(Vec3f64::new(0.0, 0.0, -9.0));
        let mut world = JoltWorld::create().unwrap();
        world
            .configure_radial_gravity(
                PlanetBodyDesc {
                    center: Vec3f64::new(1e12, -3e11, 0.0),
                    radius: 6_371_000.0,
                },
                9.81,
            )
            .unwrap();
        world.configure_terrain(Some(terrain)).unwrap();
        let scene = SceneDesc {
            boxes: vec![],
            spheres: vec![SphereDesc {
                center: start,
                velocity: [0.0; 3],
                radius: 0.36,
                mass: 80.0,
                friction: 0.8,
                restitution: 0.0,
            }],
            gravity: 9.81,
            scene_revision: 1,
        };
        world.rebuild_scene(&scene, start).unwrap();
        world.set_player_index(0).unwrap();
        for _ in 0..600 {
            world.step_scene(&scene, 1.0 / 120.0, 1).unwrap();
        }
        let (gap, n) = world
            .terrain_support(world.sphere_state(0).position, 0.36)
            .unwrap();
        assert!(gap.abs() < 0.008, "rotated rest gap={gap}");
        assert!(n.z > 0.999999);
        assert!(!world.planet_ground_included());
    }

    #[test]
    fn real_radial_tilted_1e12_rest_fall_jump_rebase() {
        let center = Vec3f64::new(1e12, -2e11, 3e11);
        let planet = PlanetBodyDesc {
            center,
            radius: 6_371_000.0,
        };
        // Tilted latitude (~35°) so up is not world +Y.
        let lat = 35.0_f64.to_radians();
        let lon = 40.0_f64.to_radians();
        let up = Vec3f64::new(lat.cos() * lon.cos(), lat.sin(), lat.cos() * lon.sin()).normalized();
        let radius = 0.36_f32;
        let surface = center.add(up.scale(planet.radius));
        let start = surface.add(up.scale(radius as f64 + 2.0));
        let scene = SceneDesc {
            boxes: vec![],
            spheres: vec![SphereDesc {
                center: start,
                velocity: [0.0; 3],
                radius,
                mass: 80.0,
                friction: 0.9,
                restitution: 0.0,
            }],
            gravity: 9.81,
            scene_revision: 1,
        };
        let mut world = JoltWorld::create().unwrap();
        world.configure_radial_gravity(planet, 9.81).unwrap();
        world.rebuild_scene(&scene, start).unwrap();
        assert!(world.planet_ground_included());
        assert_eq!(world.authored_static_count(), 0);
        assert_eq!(
            unsafe {
                JPC_BodyInterface_GetUserData(world.body_interface, world.static_bodies[0].id)
            },
            ROLE_GROUND
        );
        world.set_player_index(0).unwrap();

        // Fall direction must track −radial (not lab −Y).
        let before = world.sphere_state(0).position;
        world.step_scene(&scene, 1.0 / 120.0, 1).unwrap();
        let after = world.sphere_state(0).position;
        let delta = after.sub(before);
        let fall_dir = delta.normalized();
        assert!(
            fall_dir.dot(up) < -0.85,
            "first-step fall must be anti-radial, dot={}",
            fall_dir.dot(up)
        );

        for _ in 0..600 {
            world.step_scene(&scene, 1.0 / 120.0, 1).unwrap();
        }
        let rested = world.sphere_state(0).position;
        let alt = player_altitude(&planet, rested) - radius as f64;
        assert!(
            alt.abs() <= RADIAL_REST_HEIGHT_TOL_M,
            "rest height error={alt}m tol={RADIAL_REST_HEIGHT_TOL_M}"
        );

        // Jump: radial +velocity; AddForce gravity must not invent lab −Y motion.
        let jump_v = 4.5_f32;
        let jump = up.scale(jump_v as f64);
        world.set_sphere_velocity(0, [jump.x as f32, jump.y as f32, jump.z as f32]);
        let peak_before = player_altitude(&planet, world.sphere_state(0).position);
        let mut peak = peak_before;
        for _ in 0..180 {
            world.step_scene(&scene, 1.0 / 120.0, 1).unwrap();
            peak = peak.max(player_altitude(&planet, world.sphere_state(0).position));
        }
        assert!(
            peak > peak_before + 0.4,
            "radial jump peak={peak} from {peak_before}"
        );
        let expected_impulse_height = (jump_v as f64) * (jump_v as f64) / (2.0 * 9.81);
        assert!(
            (peak - peak_before - expected_impulse_height).abs() < 0.35,
            "jump energy consistency peak-rise={} expected≈{expected_impulse_height}",
            peak - peak_before
        );

        // Rebase preserves player role, ground role, and velocity.
        world.set_sphere_velocity(0, [1.25, -0.5, 0.75]);
        let vel_before = world.sphere_state(0).velocity;
        let pos_before = world.sphere_state(0).position;
        let shift = up
            .scale(0.0)
            .add(Vec3f64::new(up.y, -up.x, 0.0).normalized().scale(50.0));
        world.rebase(&scene, pos_before.add(shift)).unwrap();
        assert!(world.planet_ground_included());
        assert_eq!(
            unsafe {
                JPC_BodyInterface_GetUserData(world.body_interface, world.static_bodies[0].id)
            },
            ROLE_GROUND
        );
        assert_eq!(
            unsafe {
                JPC_BodyInterface_GetUserData(world.body_interface, world.dynamic_bodies[0].id)
            },
            ROLE_PLAYER
        );
        let vel_after = world.sphere_state(0).velocity;
        for i in 0..3 {
            assert!(
                (vel_after[i] - vel_before[i]).abs() < 1e-4,
                "velocity[{i}] {vel_before:?} -> {vel_after:?}"
            );
        }
        // Authored empty roles remain valid alongside generated ground.
        world.set_static_roles(&[]).unwrap();
        assert_eq!(world.authored_static_count(), 0);
    }

    const ORBIT_R: f64 = 6_371_000.0;
    const ORBIT_MAJOR: f64 = 6_571_000.0;
    const ORBIT_TUBE: f64 = 125.0;
    const ORBIT_PLAYER_R: f32 = 0.36;

    fn orbit_ring(center: Vec3f64) -> RingShellDesc {
        RingShellDesc {
            center,
            major_radius: ORBIT_MAJOR,
            tube_radius: ORBIT_TUBE,
        }
    }

    fn spawn_on_tube_floor(ring: RingShellDesc, angle: f64) -> Vec3f64 {
        let radial = Vec3f64::new(angle.cos(), 0.0, angle.sin());
        let cl = ring.center.add(radial.scale(ring.major_radius));
        cl.sub(radial.scale((ring.tube_radius - ORBIT_PLAYER_R as f64).max(0.05)))
    }

    fn make_orbit_shell_world(
        center: Vec3f64,
        angle: f64,
        extras: Vec<SphereDesc>,
        surface_g: f32,
    ) -> (JoltWorld, SceneDesc, RingShellDesc) {
        let planet = PlanetBodyDesc {
            center,
            radius: ORBIT_R,
        };
        let ring = orbit_ring(center);
        let player = spawn_on_tube_floor(ring, angle);
        let mut spheres = vec![SphereDesc {
            center: player,
            velocity: [0.0; 3],
            radius: ORBIT_PLAYER_R,
            mass: 0.093,
            friction: 0.85,
            restitution: 0.0,
        }];
        spheres.extend(extras);
        let scene = SceneDesc {
            boxes: vec![],
            spheres,
            gravity: surface_g,
            scene_revision: 1,
        };
        let mut world = JoltWorld::create().unwrap();
        world.configure_radial_gravity(planet, surface_g).unwrap();
        world.configure_ring(Some(ring)).unwrap();
        world.rebuild_scene(&scene, player).unwrap();
        (world, scene, ring)
    }

    #[test]
    fn configure_ring_before_bodies_only_and_ring_support_signs() {
        let mut world = JoltWorld::create().unwrap();
        let center = Vec3f64::new(1e12, -ORBIT_R, 3e11);
        let ring = orbit_ring(center);
        assert!(world.configure_ring(Some(ring)).is_ok());
        assert_eq!(world.ring().map(|r| r.tube_radius), Some(ORBIT_TUBE));
        let floor = spawn_on_tube_floor(ring, 0.1);
        let (gap, n) = world.ring_support(floor, ORBIT_PLAYER_R as f64).unwrap();
        assert!(gap.abs() < 0.05, "near-floor signed_gap={gap}");
        let radial = Vec3f64::new(0.1f64.cos(), 0.0, 0.1f64.sin());
        assert!(n.dot(radial) > 0.9, "floor inward points toward centerline");
        let mid = ring.center.add(radial.scale(ring.major_radius));
        let (clear, _) = world.ring_support(mid, ORBIT_PLAYER_R as f64).unwrap();
        assert!(clear > 100.0, "centerline clearance={clear}");
        let scene = SceneDesc {
            boxes: vec![],
            spheres: vec![SphereDesc {
                center: floor,
                velocity: [0.0; 3],
                radius: ORBIT_PLAYER_R,
                mass: 1.0,
                friction: 0.5,
                restitution: 0.0,
            }],
            gravity: 0.0,
            scene_revision: 1,
        };
        world.rebuild_scene(&scene, floor).unwrap();
        assert!(
            world.configure_ring(None).is_err(),
            "configure_ring must reject after bodies exist"
        );
    }

    #[test]
    fn real_jolt_125m_tube_rest_jump_ceiling_side_high_speed() {
        let center = Vec3f64::new(6.4e6, -ORBIT_R, 1.2e5);
        let g = 7.85_f32;
        let (mut world, scene, ring) = make_orbit_shell_world(center, 0.15, vec![], g);
        assert!(!world.planet_ground_included(), "no fake ground at orbit");
        assert!(world.ring_patch_count() >= 1);
        assert_eq!(world.authored_static_count(), 0);
        assert!(world
            .static_bodies
            .iter()
            .any(|b| matches!(b.shape, BodyShape::RingShell { .. })));
        assert_eq!(
            unsafe {
                JPC_BodyInterface_GetUserData(
                    world.body_interface,
                    world
                        .static_bodies
                        .iter()
                        .find(|b| matches!(b.shape, BodyShape::RingShell { .. }))
                        .unwrap()
                        .id,
                )
            },
            ROLE_RING
        );
        world.set_player_index(0).unwrap();
        world.set_static_roles(&[]).unwrap();

        for _ in 0..180 {
            world.step_scene(&scene, 1.0 / 60.0, 2).unwrap();
            let d = tube_dist(ring, world.sphere_state(0).position);
            assert!(
                d <= ring.tube_radius - ORBIT_PLAYER_R as f64 + ring_shell::CONTACT_ERROR_BUDGET,
                "rest floor penetrate d={d}"
            );
        }
        let rested = world.sphere_state(0).position;
        let (gap, _) = world.ring_support(rested, ORBIT_PLAYER_R as f64).unwrap();
        assert!(
            gap.abs() <= ring_shell::CONTACT_ERROR_BUDGET + 0.003,
            "rest signed_gap={gap}"
        );

        // Jump toward tube centerline (away from floor).
        let inward = ring_interior_normal(ring, rested);
        world.set_sphere_velocity(
            0,
            [
                (inward.x * 6.0) as f32,
                (inward.y * 6.0) as f32,
                (inward.z * 6.0) as f32,
            ],
        );
        let mut peak_gap = gap;
        for _ in 0..90 {
            world.step_scene(&scene, 1.0 / 60.0, 2).unwrap();
            let p = world.sphere_state(0).position;
            let (g2, _) = world.ring_support(p, ORBIT_PLAYER_R as f64).unwrap();
            peak_gap = peak_gap.max(g2);
            assert!(
                tube_dist(ring, p)
                    <= ring.tube_radius - ORBIT_PLAYER_R as f64
                        + ring_shell::CONTACT_ERROR_BUDGET
                        + 0.01
            );
        }
        assert!(peak_gap > gap + 0.3, "jump peak_gap={peak_gap} from {gap}");

        // High-speed ceiling / side hits (30 m/s), actual Update.
        let angle = 0.15_f64;
        let radial = Vec3f64::new(angle.cos(), 0.0, angle.sin());
        let cl = ring.center.add(radial.scale(ring.major_radius));
        for (name, axis) in [("ceiling", radial), ("side", Vec3f64::new(0.0, 1.0, 0.0))] {
            let ball = SphereDesc {
                center: cl.add(axis.scale(ring.tube_radius - 1.2)),
                velocity: [
                    (axis.x * 30.0) as f32,
                    (axis.y * 30.0) as f32,
                    (axis.z * 30.0) as f32,
                ],
                radius: 0.35,
                mass: 0.4,
                friction: 0.85,
                restitution: 0.0,
            };
            let (mut w, sc, _) = make_orbit_shell_world(center, angle, vec![ball], 0.0);
            for _ in 0..90 {
                w.step_scene(&sc, 1.0 / 60.0, 2).unwrap();
                let d = tube_dist(ring, w.sphere_state(1).position);
                assert!(
                    d <= ring.tube_radius - 0.35 + ring_shell::CONTACT_ERROR_BUDGET + 0.01,
                    "{name} penetrate d={d}"
                );
            }
        }
    }

    #[test]
    fn real_jolt_ring_move_rebase_across_patch_no_fake_ground() {
        let center = Vec3f64::new(6.4e6, -ORBIT_R, 0.0);
        let (mut world, scene, ring) = make_orbit_shell_world(center, 0.0, vec![], 4.9);
        assert!(!world.planet_ground_included());
        let cell = ring.arc_cell_length();
        let ring0 = world.ring_rebuild_count();
        let rebuild0 = world.rebuild_count();
        let speed = 16.0_f64;
        let frames = ((cell * 2.5 / speed) * 60.0).ceil() as i32;
        let mut last_range = world.ring_patch_range();
        let mut patch_events = 0u64;
        for _ in 0..frames {
            let st = world.sphere_state(0);
            let a = ring_angle(ring, st.position);
            let tangent = Vec3f64::new(-a.sin(), 0.0, a.cos());
            let v = Vec3f64::new(
                st.velocity[0] as f64,
                st.velocity[1] as f64,
                st.velocity[2] as f64,
            );
            let along = v.dot(tangent);
            let lateral = v.sub(tangent.scale(along));
            let desired = tangent.scale(speed).add(lateral.scale(0.2));
            world.set_sphere_velocity(0, [desired.x as f32, desired.y as f32, desired.z as f32]);
            world.step_scene(&scene, 1.0 / 60.0, 2).unwrap();
            let d = tube_dist(ring, world.sphere_state(0).position);
            assert!(
                d <= ring.tube_radius - ORBIT_PLAYER_R as f64
                    + ring_shell::CONTACT_ERROR_BUDGET
                    + 0.01,
                "travel penetrate d={d}"
            );
            let range = world.ring_patch_range();
            if range != last_range {
                patch_events += 1;
                last_range = range;
            }
        }
        assert!(
            world.ring_rebuild_count() > ring0 || patch_events > 0,
            "must cross patch boundary (ring_rebuild={}→{}, events={})",
            ring0,
            world.ring_rebuild_count(),
            patch_events
        );

        // Live rebase across a large world offset while preserving velocity + no ground.
        let before = world.sphere_state(0);
        let shift = Vec3f64::new(80.0, 0.0, -40.0);
        world.rebase(&scene, before.position.add(shift)).unwrap();
        assert!(!world.planet_ground_included());
        assert!(world.ring_patch_count() >= 1);
        assert_eq!(world.authored_static_count(), 0);
        let after = world.sphere_state(0);
        for i in 0..3 {
            assert!((after.velocity[i] - before.velocity[i]).abs() < 1e-3);
        }
        assert!(world.rebuild_count() > rebuild0);
        for _ in 0..30 {
            world.step_scene(&scene, 1.0 / 60.0, 2).unwrap();
            assert!(
                tube_dist(ring, world.sphere_state(0).position)
                    <= ring.tube_radius - ORBIT_PLAYER_R as f64
                        + ring_shell::CONTACT_ERROR_BUDGET
                        + 0.01
            );
        }
    }

    /// Sphere-bottom surrogate for ring gap probes (not a rendered skeletal sole).
    fn orbit_actor_feet(
        pos: Vec3f64,
        body: Vec3f64,
        radius: f64,
    ) -> (Vec3f64, Vec3f64) {
        let p = crate::math::Vec3::new(pos.x, pos.y, pos.z);
        let c = crate::math::Vec3::new(body.x, body.y, body.z);
        let up = crate::math::Vec3::body_up(p, c);
        let upv = Vec3f64::new(up.x, up.y, up.z);
        (pos.sub(upv.scale(radius)), upv)
    }

    #[test]
    fn orbit_actor_visual_feet_gap_stable_across_rebase_rejects_25m_render_radius() {
        let planet_center = Vec3f64::new(6.4e6, -ORBIT_R, 0.0);
        let (mut world, scene, ring) = make_orbit_shell_world(planet_center, 0.0, vec![], 4.9);
        world.set_player_index(0).unwrap();
        for _ in 0..180 {
            world.step_scene(&scene, 1.0 / 60.0, 2).unwrap();
        }
        let radius = ORBIT_PLAYER_R as f64;
        let gap_at = |world: &JoltWorld, pos: Vec3f64, r: f64| {
            world.ring_support(pos, r).unwrap().0
        };
        let measure = |world: &JoltWorld| {
            let st = world.sphere_state(0);
            let (feet, up) = orbit_actor_feet(st.position, planet_center, radius);
            let gap_feet = gap_at(world, feet, 0.0);
            let gap_sphere = gap_at(world, st.position, radius);
            (gap_feet, gap_sphere, feet, up, st.position)
        };
        let (gap_feet_before, gap_sphere_before, feet_before, up_before, _) = measure(&world);
        assert!(
            gap_feet_before.abs() <= ring_shell::CONTACT_ERROR_BUDGET + 0.01,
            "visual feet must rest on 125m shell, signed_gap={gap_feet_before}"
        );
        assert!(
            (gap_sphere_before - gap_feet_before).abs() < 0.02,
            "sphere-only probe hides feet offset: feet={gap_feet_before} sphere={gap_sphere_before}"
        );
        let dist_cl = ring.tube_radius - gap_feet_before;
        let historical_25m_clearance = 25.0 - dist_cl;
        assert!(
            historical_25m_clearance < -90.0,
            "negative control: 25m render radius would place feet far below tube (clearance={historical_25m_clearance})"
        );

        let shift = Vec3f64::new(80.0, 0.0, -40.0);
        let anchor_before = world.anchor();
        let pos_before = world.sphere_state(0).position;
        let anchor_after = pos_before.add(shift);
        world.rebase(&scene, anchor_after).unwrap();
        let (gap_feet_after, gap_sphere_after, feet_after, up_after, _) = measure(&world);
        assert!((gap_feet_after - gap_feet_before).abs() < 0.01);
        assert!((gap_sphere_after - gap_sphere_before).abs() < 0.01);
        assert!(
            feet_after.sub(feet_before).length() < 0.02,
            "rebase preserves world feet_world before={feet_before:?} after={feet_after:?}"
        );
        let feet_local_before = feet_before.sub(anchor_before);
        let feet_local_after = feet_after.sub(anchor_after);
        let anchor_delta = anchor_before.sub(anchor_after);
        assert!(
            feet_local_after.sub(feet_local_before).sub(anchor_delta).length() < 0.02,
            "local feet shift with anchor delta={anchor_delta:?}"
        );
        assert!((up_after.dot(up_before) - 1.0).abs() < 1e-6);

        for _ in 0..45 {
            world.step_scene(&scene, 1.0 / 60.0, 2).unwrap();
            let (g_feet, g_sphere, _, _, pos) = measure(&world);
            assert!(g_feet.abs() <= ring_shell::CONTACT_ERROR_BUDGET + 0.02);
            assert!((g_sphere - g_feet).abs() < 0.03);
            assert!(tube_dist(ring, pos) <= ring.tube_radius - radius + ring_shell::CONTACT_ERROR_BUDGET + 0.01);
        }
    }
}
