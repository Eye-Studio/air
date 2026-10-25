//! Owning native Jolt world adapter (feature `native-jolt`).
//!
//! Binding: crates.io `joltc-sys = 0.3.1+Jolt-5.0.0` (SecondHalfGames/jolt-rust,
//! Jolt Physics 5.0.0 via JoltC). Not wired into the game host yet.
//!
//! World positions stay f64; Jolt sees only local floats after `world - anchor`.
//! `joltc-sys` 0.3.1 has no `SetGravity`; gravity uses Jolt's default
//! `(0, -9.81, 0)` scaled per-body via `GravityFactor`.
//!
//! Rebuild ownership: only `scene_revision` (or first init) rebuilds from authored
//! descriptors. Automatic rebase anchors from the live Jolt sphere pose, not
//! authored `spheres[i].center`.

#![allow(non_snake_case)]

use std::ffi::{c_uint, c_void, CStr};
use std::ptr;
use std::sync::Once;

use joltc_sys::*;

pub const BINDING_CRATE: &str = "joltc-sys";
pub const BINDING_VERSION: &str = "0.3.1+Jolt-5.0.0";
pub const JOLT_PHYSICS_VERSION: &str = "5.0.0";
pub const REBASE_LIMIT: f64 = 180.0;
pub const DEFAULT_CONVEX_RADIUS: f32 = 0.05;
const JOLT_DEFAULT_G: f32 = 9.81;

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

#[derive(Clone, Debug, Default)]
pub struct SceneDesc {
    pub boxes: Vec<OrientedBoxDesc>,
    pub spheres: Vec<SphereDesc>,
    /// Desired gravity magnitude along −Y (Jolt default axis). `0` disables gravity.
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

struct BodySlot {
    id: JPC_BodyID,
}

/// Owns one Jolt `PhysicsSystem` plus filters / allocators. Not the game default.
pub struct JoltWorld {
    contact_listener: *mut c_void,
    player_index: Option<usize>,
    static_roles: Vec<u64>,
    physics: *mut JPC_PhysicsSystem,
    body_interface: *mut JPC_BodyInterface,
    temp_allocator: *mut JPC_TempAllocatorImpl,
    job_system: *mut JPC_JobSystemThreadPool,
    broad_phase_layer_interface: *mut JPC_BroadPhaseLayerInterface,
    object_vs_broad_phase: *mut JPC_ObjectVsBroadPhaseLayerFilter,
    object_layer_pair: *mut JPC_ObjectLayerPairFilter,
    anchor: Vec3f64,
    gravity: f32,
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
                1024,
                0,
                1024,
                1024,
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
                anchor: Vec3f64::default(),
                gravity: JOLT_DEFAULT_G,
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

    pub fn sphere_count(&self) -> usize {
        self.dynamic_bodies.len()
    }

    pub fn scene_revision(&self) -> Option<u64> {
        self.scene_revision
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
        for b in &scene.boxes {
            self.add_static_box(b)?;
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
    /// Automatic rebase uses the live Jolt pose of sphere 0 as the new anchor.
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
        if !need_rebuild && !self.dynamic_bodies.is_empty() {
            let p = self.sphere_state(0).position;
            if p.sub(self.anchor).length() > REBASE_LIMIT {
                need_rebase = true;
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
            let live_anchor = self.sphere_state(0).position;
            self.rebase(scene, live_anchor)?;
            stats.rebased = true;
            stats.rebuilt = true;
            stats.rebuild_count = self.rebuild_count;
        } else if (scene.gravity - self.gravity).abs() > 1e-6 {
            self.gravity = scene.gravity;
            self.apply_gravity_factors();
        }
        self.step(dt, collision_steps)?;
        stats.static_count = self.static_bodies.len();
        stats.dynamic_count = self.dynamic_bodies.len();
        Ok(stats)
    }

    pub fn step(&mut self, dt: f32, collision_steps: i32) -> Result<(), String> {
        validate_dt(dt)?;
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
                    2,
                );
            }
            JPC_BodyInterface_SetUserData(self.body_interface, self.dynamic_bodies[index].id, 1);
        }
        self.player_index = Some(index);
        Ok(())
    }

    pub fn set_static_roles(&mut self, roles: &[u64]) -> Result<(), String> {
        if roles.len() != self.static_bodies.len() || roles.iter().any(|r| !matches!(r, 3 | 4 | 5))
        {
            return Err("Authored static roles must match owned Jolt bodies".into());
        }
        self.static_roles = roles.to_vec();
        for (body, role) in self.static_bodies.iter().zip(roles) {
            unsafe {
                JPC_BodyInterface_SetUserData(self.body_interface, body.id, *role);
            }
        }
        Ok(())
    }

    fn apply_gravity_factors(&mut self) {
        let factor = gravity_factor(self.gravity);
        unsafe {
            for slot in &self.dynamic_bodies {
                JPC_BodyInterface_SetGravityFactor(self.body_interface, slot.id, factor);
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
    }

    fn add_static_box(&mut self, desc: &OrientedBoxDesc) -> Result<(), String> {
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
            UserData: self
                .static_roles
                .get(self.static_bodies.len())
                .copied()
                .unwrap_or(4),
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
            self.static_bodies.push(BodySlot { id });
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
        let settings = JPC_BodyCreationSettings {
            Position: rvec3(local[0] as Real, local[1] as Real, local[2] as Real),
            Rotation: quat_identity(),
            MotionType: JPC_MOTION_TYPE_DYNAMIC,
            UserData: if self.player_index == Some(self.dynamic_bodies.len()) {
                1
            } else {
                2
            },
            ObjectLayer: OL_MOVING,
            Shape: shape,
            Friction: desc.friction,
            Restitution: desc.restitution,
            GravityFactor: gravity_factor(self.gravity),
            LinearVelocity: vec3(desc.velocity[0], desc.velocity[1], desc.velocity[2]),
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
            self.dynamic_bodies.push(BodySlot { id });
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
}
