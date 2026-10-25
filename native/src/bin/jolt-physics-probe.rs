//! Executable contact/rebase validation against the real `joltc-sys` Jolt binding.
//! Build: `native/tools/run-jolt-probe.ps1` or
//! `cargo run --features native-jolt --bin jolt-physics-probe`

#![allow(dead_code)]

#[path = "../physics/jolt.rs"]
mod jolt;
#[path = "../physics/ring_shell.rs"]
mod ring_shell;

use jolt::{
    sphere_obb_separation, OrientedBoxDesc, SceneDesc, SphereDesc, Vec3f64, JoltWorld,
    BINDING_CRATE, BINDING_VERSION, JOLT_PHYSICS_VERSION, REBASE_LIMIT,
};

fn main() {
    println!(
        "jolt-physics-probe binding={BINDING_CRATE}@{BINDING_VERSION} jolt={JOLT_PHYSICS_VERSION}"
    );

    fall_and_rest();
    oriented_box_blocking();
    two_dynamic_spheres();
    substeps_advance_farther();
    planet_scale_translated_equivalence();
    rebase_continuity();
    cleanup_and_recreate();
    invalid_dt_rejected();

    println!("jolt-physics-probe: ALL ASSERTIONS PASSED");
}

fn floor_box(y: f64) -> OrientedBoxDesc {
    OrientedBoxDesc {
        center: Vec3f64::new(0.0, y, 0.0),
        axis_x: [1.0, 0.0, 0.0],
        axis_y: [0.0, 1.0, 0.0],
        axis_z: [0.0, 0.0, 1.0],
        half: [40.0, 0.5, 40.0],
        friction: 0.9,
        restitution: 0.0,
        convex_radius: None,
    }
}

fn sphere_at(pos: Vec3f64, radius: f32, mass: f32) -> SphereDesc {
    SphereDesc {
        center: pos,
        velocity: [0.0, 0.0, 0.0],
        radius,
        mass,
        friction: 0.5,
        restitution: 0.05,
    }
}

fn fall_and_rest() {
    let mut world = JoltWorld::create().expect("create world");
    let radius = 0.5_f32;
    let scene = SceneDesc {
        boxes: vec![floor_box(-0.5)],
        spheres: vec![sphere_at(Vec3f64::new(0.0, 4.0, 0.0), radius, 1.0)],
        gravity: 9.81,
        scene_revision: 1,
    };
    world
        .rebuild_scene(&scene, Vec3f64::new(0.0, 4.0, 0.0))
        .expect("rebuild");
    let y0 = world.sphere_state(0).position.y;
    // Authored descriptors stay frozen; revision owns rebuild.
    for _ in 0..30 {
        world.step_scene(&scene, 1.0 / 60.0, 1).expect("step");
    }
    let mid = world.sphere_state(0);
    assert!(
        mid.position.y < y0 - 0.5,
        "falling: expected drop, y0={y0} y={}",
        mid.position.y
    );
    assert!(
        mid.velocity[1] < -0.5,
        "falling: expected downward velocity, vy={}",
        mid.velocity[1]
    );
    for _ in 0..240 {
        world.step_scene(&scene, 1.0 / 60.0, 1).expect("step");
    }
    let rest = world.sphere_state(0);
    let expected_y = radius as f64;
    assert!(
        (rest.position.y - expected_y).abs() < 0.08,
        "resting: y={} expected~{}",
        rest.position.y,
        expected_y
    );
    assert!(
        rest.velocity[1].abs() < 0.35,
        "resting: |vy|={} too large",
        rest.velocity[1]
    );
    assert_eq!(world.rebuild_count(), 1, "frozen descriptors must not rebuild");
    println!(
        "pass fall_and_rest y={:.4} vy={:.4} rebuilds={}",
        rest.position.y,
        rest.velocity[1],
        world.rebuild_count()
    );
}

fn make_wall(oriented: bool) -> OrientedBoxDesc {
    let s = std::f64::consts::FRAC_1_SQRT_2;
    if oriented {
        OrientedBoxDesc {
            center: Vec3f64::new(2.0, 1.0, 0.0),
            axis_x: [s, 0.0, -s],
            axis_y: [0.0, 1.0, 0.0],
            axis_z: [s, 0.0, s],
            half: [0.25, 1.0, 2.0],
            friction: 0.05,
            restitution: 0.0,
            convex_radius: Some(0.01),
        }
    } else {
        OrientedBoxDesc {
            center: Vec3f64::new(2.0, 1.0, 0.0),
            axis_x: [1.0, 0.0, 0.0],
            axis_y: [0.0, 1.0, 0.0],
            axis_z: [0.0, 0.0, 1.0],
            half: [0.25, 1.0, 2.0],
            friction: 0.05,
            restitution: 0.0,
            convex_radius: Some(0.01),
        }
    }
}

struct WallContactTrace {
    contact_frames: usize,
    min_signed: f64,
    worst_inward_speed_after_contact: f32,
    peak_deflection_axis: f64,
    first_contact_normal: Vec3f64,
}

fn run_wall_case(oriented: bool) -> WallContactTrace {
    let mut world = JoltWorld::create().expect("create world");
    let wall = make_wall(oriented);
    let radius = 0.4_f64;
    let scene = SceneDesc {
        boxes: vec![floor_box(-0.5), wall],
        spheres: vec![SphereDesc {
            center: Vec3f64::new(0.0, 0.5, 0.0),
            velocity: [6.0, 0.0, 0.0],
            radius: radius as f32,
            mass: 1.0,
            friction: 0.05,
            restitution: 0.0,
        }],
        gravity: 9.81,
        scene_revision: 2,
    };
    world
        .rebuild_scene(&scene, scene.spheres[0].center)
        .expect("rebuild");

    let mut contact_frames = 0usize;
    let mut min_signed = f64::INFINITY;
    let mut seen_contact = false;
    let mut worst_inward_speed = 0.0_f32;
    let mut touching_velocity_samples = 0usize;
    let mut previous_touching = false;
    let mut peak_deflection = 0.0_f64;
    let mut first_contact_normal = Vec3f64::new(0.0, 1.0, 0.0);

    for _ in 0..120 {
        let st = world.sphere_state(0);
        let sep = sphere_obb_separation(st.position, radius, &wall);
        // Discrete contact can first enter the 2 cm solver slop before the
        // next update resolves velocity. Check consecutive touching states.
        let resolved_contact = previous_touching && sep.signed_distance <= 1e-4;
        previous_touching = sep.within_finite_extent && sep.signed_distance <= 1e-4;
        if sep.within_finite_extent {
            min_signed = min_signed.min(sep.signed_distance);
            assert!(
                sep.signed_distance > -0.035,
                "wall penetration exceeds contact slop: signed={}",
                sep.signed_distance
            );
            // Approaching the thin face from the −axis_x side.
            let approaching = sep.local.x < wall.half[0] as f64 + radius + 0.35;
            if approaching && sep.signed_distance < 0.12 {
                contact_frames += 1;
                if !seen_contact {
                    seen_contact = true;
                    first_contact_normal = sep.normal;
                }
                let n_speed = st.velocity[0] * sep.normal.x as f32
                    + st.velocity[1] * sep.normal.y as f32
                    + st.velocity[2] * sep.normal.z as f32;
                // After contact, normal velocity should not keep plunging inward.
                if resolved_contact {
                    touching_velocity_samples += 1;
                    worst_inward_speed = worst_inward_speed.min(n_speed);
                }
                // Deflection off the primary +X launch direction.
                let deflect = st.velocity[2].abs() as f64;
                peak_deflection = peak_deflection.max(deflect);
            }
        }
        world.step_scene(&scene, 1.0 / 60.0, 1).expect("step");
    }

    assert!(
        contact_frames >= 3,
        "expected multi-frame contact while in wall extent (oriented={oriented}), frames={contact_frames}, min_signed={min_signed}"
    );
    assert!(
        min_signed < 0.08,
        "expected near-contact signed separation, min_signed={min_signed}"
    );
    assert!(
        touching_velocity_samples >= 3,
        "expected resolved wall-touch velocity samples, got {touching_velocity_samples}"
    );
    assert!(
        worst_inward_speed > -0.3,
        "velocity still plunges into contacted wall: n_speed={worst_inward_speed}"
    );

    WallContactTrace {
        contact_frames,
        min_signed,
        worst_inward_speed_after_contact: worst_inward_speed,
        peak_deflection_axis: peak_deflection,
        first_contact_normal,
    }
}

fn oriented_box_blocking() {
    let obb = run_wall_case(true);
    let aabb = run_wall_case(false);

    // Missing OBB rotation would make the diagonal wall behave like the AABB case.
    assert!(
        obb.first_contact_normal.z.abs() > 0.35,
        "oriented wall contact normal must carry Z from 45deg yaw, n={:?}",
        obb.first_contact_normal.to_array()
    );
    assert!(
        aabb.first_contact_normal.x.abs() > 0.85
            && aabb.first_contact_normal.z.abs() < 0.25,
        "axis-aligned wall contact normal must be ~±X, n={:?}",
        aabb.first_contact_normal.to_array()
    );
    assert!(
        obb.peak_deflection_axis > 0.75,
        "oriented wall must deflect launch into Z, |vz| peak={}",
        obb.peak_deflection_axis
    );
    assert!(
        aabb.peak_deflection_axis < 0.35,
        "axis-aligned wall must not invent Z deflection, |vz| peak={}",
        aabb.peak_deflection_axis
    );
    assert!(
        (obb.first_contact_normal.x - aabb.first_contact_normal.x).abs() > 0.2
            || (obb.first_contact_normal.z - aabb.first_contact_normal.z).abs() > 0.2,
        "OBB vs AABB contact normals must differ"
    );

    println!(
        "pass oriented_box_blocking obb_frames={} min_signed={:.4} n=({:.3},{:.3},{:.3}) |vz|={:.3}; aabb_frames={} n=({:.3},{:.3},{:.3}) |vz|={:.3}",
        obb.contact_frames,
        obb.min_signed,
        obb.first_contact_normal.x,
        obb.first_contact_normal.y,
        obb.first_contact_normal.z,
        obb.peak_deflection_axis,
        aabb.contact_frames,
        aabb.first_contact_normal.x,
        aabb.first_contact_normal.y,
        aabb.first_contact_normal.z,
        aabb.peak_deflection_axis
    );
}

fn two_dynamic_spheres() {
    let mut world = JoltWorld::create().expect("create world");
    let r = 0.5_f64;
    let scene = SceneDesc {
        boxes: vec![floor_box(-0.5)],
        spheres: vec![
            SphereDesc {
                center: Vec3f64::new(-1.0, 0.5, 0.0),
                velocity: [4.0, 0.0, 0.0],
                radius: r as f32,
                mass: 1.0,
                friction: 0.05,
                restitution: 0.2,
            },
            SphereDesc {
                center: Vec3f64::new(1.0, 0.5, 0.0),
                velocity: [-4.0, 0.0, 0.0],
                radius: r as f32,
                mass: 1.0,
                friction: 0.05,
                restitution: 0.2,
            },
        ],
        gravity: 9.81,
        scene_revision: 3,
    };
    world
        .rebuild_scene(&scene, scene.spheres[0].center)
        .expect("rebuild");

    let min_center_sep = 2.0 * r;
    let mut saw_contact = false;
    let mut order_flips = 0usize;
    let mut prev_order = -1_i32;
    let mut vx0_after = 4.0_f32;
    let mut vx1_after = -4.0_f32;

    for _ in 0..90 {
        let a = world.sphere_state(0);
        let b = world.sphere_state(1);
        let sep = a.position.sub(b.position).length();
        assert!(
            sep + 1e-4 >= min_center_sep - 0.12,
            "pass-through/penetration: center sep={sep} min={min_center_sep}"
        );
        let order = if a.position.x < b.position.x {
            -1
        } else if a.position.x > b.position.x {
            1
        } else {
            0
        };
        if prev_order != 0 && order != 0 && order != prev_order {
            order_flips += 1;
            // A true ghost pass-through flips order while still deeply overlapping.
            assert!(
                sep + 1e-4 >= min_center_sep - 0.15,
                "order flip with overlap implies tunneling: sep={sep}"
            );
        }
        if order != 0 {
            prev_order = order;
        }
        if sep < min_center_sep + 0.08 {
            saw_contact = true;
            vx0_after = a.velocity[0];
            vx1_after = b.velocity[0];
        }
        world.step_scene(&scene, 1.0 / 60.0, 1).expect("step");
    }

    let a = world.sphere_state(0);
    let b = world.sphere_state(1);
    assert!(saw_contact, "two spheres never reached contact separation");
    assert!(
        order_flips <= 2,
        "excessive center-order flips suggest tunneling: flips={order_flips}"
    );
    // Momentum exchange for equal mass head-on: A slows/reverses, B slows/reverses.
    assert!(
        vx0_after < 2.0 && vx1_after > -2.0,
        "momentum not exchanged at contact: vx=({vx0_after}, {vx1_after})"
    );
    assert!(
        a.velocity[0] < 3.5 && b.velocity[0] > -3.5,
        "final velocities still near launch: vx=({}, {})",
        a.velocity[0],
        b.velocity[0]
    );
    let final_sep = a.position.sub(b.position).length();
    assert!(
        final_sep + 1e-4 >= min_center_sep - 0.12,
        "final separation collapsed: {final_sep}"
    );
    println!(
        "pass two_dynamic_spheres contact=1 flips={order_flips} sep_final={final_sep:.3} vx_contact=({vx0_after:.3},{vx1_after:.3}) vx_final=({:.3},{:.3})",
        a.velocity[0],
        b.velocity[0]
    );
}

fn substeps_advance_farther() {
    let mk = || {
        let mut world = JoltWorld::create().expect("create");
        let scene = SceneDesc {
            boxes: vec![],
            spheres: vec![SphereDesc {
                center: Vec3f64::new(0.0, 10.0, 0.0),
                velocity: [0.0, 0.0, 0.0],
                radius: 0.5,
                mass: 1.0,
                friction: 0.0,
                restitution: 0.0,
            }],
            gravity: 9.81,
            scene_revision: 4,
        };
        world
            .rebuild_scene(&scene, scene.spheres[0].center)
            .expect("rebuild");
        (world, scene)
    };
    let (mut one, scene_one) = mk();
    let (mut many, scene_many) = mk();
    one.step_scene(&scene_one, 1.0 / 30.0, 1).expect("step1");
    many.step_scene(&scene_many, 1.0 / 30.0, 4).expect("step4");
    let y1 = one.sphere_state(0).position.y;
    let y4 = many.sphere_state(0).position.y;
    assert!(y1 < 10.0 && y4 < 10.0, "substeps must allow gravity integration");
    assert!(
        (y1 - y4).abs() < 0.05,
        "substep parity within tolerance: y1={y1} y4={y4}"
    );
    println!("pass substeps_advance_farther y1={y1:.5} y4={y4:.5}");
}

fn planet_scale_translated_equivalence() {
    let offset = Vec3f64::new(6_371_000.0, 200_000.0, -1_500_000.0);
    let run = |origin: Vec3f64| {
        let mut world = JoltWorld::create().expect("create");
        let scene = SceneDesc {
            boxes: vec![OrientedBoxDesc {
                center: origin.add(Vec3f64::new(0.0, -0.5, 0.0)),
                axis_x: [1.0, 0.0, 0.0],
                axis_y: [0.0, 1.0, 0.0],
                axis_z: [0.0, 0.0, 1.0],
                half: [8.0, 0.5, 8.0],
                friction: 0.9,
                restitution: 0.0,
                convex_radius: None,
            }],
            spheres: vec![sphere_at(origin.add(Vec3f64::new(0.0, 3.0, 0.0)), 0.5, 1.0)],
            gravity: 9.81,
            scene_revision: 5,
        };
        // Anchor = planet origin; bodies get (world - anchor) before f32.
        world.rebuild_scene(&scene, origin).expect("rebuild");
        let local0 = world.sphere_state(0).position.sub(origin);
        assert!(
            (local0.x).abs() < 1e-5 && (local0.z).abs() < 1e-5 && (local0.y - 3.0).abs() < 1e-4,
            "initial local after f64 subtract mismatch: {:?}",
            local0.to_array()
        );
        for _ in 0..120 {
            world.step_scene(&scene, 1.0 / 60.0, 1).expect("step");
        }
        let st = world.sphere_state(0);
        (st.position.sub(origin), st.velocity)
    };
    let (local_a, vel_a) = run(Vec3f64::default());
    let (local_b, vel_b) = run(offset);
    let pos_err = local_a.sub(local_b).length();
    let vel_err = ((vel_a[0] - vel_b[0]).powi(2)
        + (vel_a[1] - vel_b[1]).powi(2)
        + (vel_a[2] - vel_b[2]).powi(2))
    .sqrt();
    assert!(
        pos_err < 1e-3,
        "planet-scale translated equivalence pos_err={pos_err}"
    );
    assert!(
        vel_err < 1e-2,
        "planet-scale translated equivalence vel_err={vel_err}"
    );
    println!("pass planet_scale_translated_equivalence pos_err={pos_err:.3e} vel_err={vel_err:.3e}");
}

fn rebase_continuity() {
    let mut world = JoltWorld::create().expect("create");
    // Zero gravity + long floor so constant velocity can cross REBASE_LIMIT twice.
    // 100 m/s * 500/60 s ≈ 833 m >> 2*180.
    let authored = SceneDesc {
        boxes: vec![OrientedBoxDesc {
            center: Vec3f64::new(0.0, -0.5, 0.0),
            axis_x: [1.0, 0.0, 0.0],
            axis_y: [0.0, 1.0, 0.0],
            axis_z: [0.0, 0.0, 1.0],
            half: [2000.0, 0.5, 20.0],
            friction: 0.0,
            restitution: 0.0,
            convex_radius: None,
        }],
        spheres: vec![SphereDesc {
            center: Vec3f64::new(0.0, 0.5, 0.0),
            velocity: [100.0, 0.0, 0.0],
            radius: 0.5,
            mass: 1.0,
            friction: 0.0,
            restitution: 0.0,
        }],
        gravity: 0.0,
        scene_revision: 6,
    };
    world
        .rebuild_scene(&authored, authored.spheres[0].center)
        .expect("rebuild");
    let rebuilds_before = world.rebuild_count();
    assert_eq!(rebuilds_before, 1);

    let mut rebase_events = 0u64;
    let mut max_rebuild_jump = 0u64;
    let mut prev_rebuilds = rebuilds_before;
    let mut y_samples: Vec<f64> = Vec::new();
    let mut vx_samples: Vec<f32> = Vec::new();

    // Keep authored descriptors UNCHANGED across the whole run.
    for _ in 0..500 {
        let before = world.rebuild_count();
        let stats = world
            .step_scene(&authored, 1.0 / 60.0, 1)
            .expect("step");
        let after = world.rebuild_count();
        let jump = after - before;
        max_rebuild_jump = max_rebuild_jump.max(jump);
        if stats.rebased {
            rebase_events += 1;
            let st = world.sphere_state(0);
            y_samples.push(st.position.y);
            vx_samples.push(st.velocity[0]);
            // Live pose must be the rebase anchor, not the frozen authored center.
            let anchor = world.anchor();
            let live = st.position;
            assert!(
                live.sub(anchor).length() < 5.0,
                "rebase anchor must track live pose, live={:?} anchor={:?}",
                live.to_array(),
                anchor.to_array()
            );
            assert!(
                authored.spheres[0].center.sub(anchor).length() > REBASE_LIMIT * 0.5,
                "anchor must not stay at frozen authored center {:?}",
                authored.spheres[0].center.to_array()
            );
        }
        prev_rebuilds = after;
    }

    let final_st = world.sphere_state(0);
    assert!(
        final_st.position.x > 2.0 * REBASE_LIMIT,
        "need travel past two rebase limits, x={}",
        final_st.position.x
    );
    assert!(
        rebase_events >= 2,
        "expected >=2 automatic rebases, got {rebase_events}"
    );
    assert!(
        world.rebuild_count() >= rebuilds_before + 2,
        "rebuild count must rise with rebases: {} -> {}",
        rebuilds_before,
        world.rebuild_count()
    );
    // Bounded: one rebuild per rebase event, not every frame after crossing.
    assert!(
        max_rebuild_jump <= 1,
        "rebuild jumped by {max_rebuild_jump} in one step"
    );
    assert!(
        world.rebuild_count() <= rebuilds_before + rebase_events + 1,
        "unbounded rebuilds: count={} rebases={rebase_events}",
        world.rebuild_count()
    );
    // After last rebase, stepping with unchanged authored scene must not rebuild each frame.
    let settled = world.rebuild_count();
    for _ in 0..30 {
        let stats = world
            .step_scene(&authored, 1.0 / 60.0, 1)
            .expect("post-rebase step");
        assert!(!stats.rebuilt && !stats.rebased, "post-limit frame rebuilt/rebased unexpectedly");
    }
    assert_eq!(
        world.rebuild_count(),
        settled,
        "unchanged authored descriptors must not rebuild every frame after rebase"
    );

    for (i, y) in y_samples.iter().enumerate() {
        assert!(
            (y - 0.5).abs() < 0.2,
            "rebase {i} lost floor contact height y={y}"
        );
    }
    for (i, vx) in vx_samples.iter().enumerate() {
        assert!(
            *vx > 50.0,
            "rebase {i} lost forward velocity continuity vx={vx}"
        );
    }
    assert!(
        (final_st.position.y - 0.5).abs() < 0.2,
        "final floor contact height y={}",
        final_st.position.y
    );
    assert!(
        final_st.velocity[0] > 50.0,
        "final forward velocity vx={}",
        final_st.velocity[0]
    );
    let _ = prev_rebuilds;

    println!(
        "pass rebase_continuity x={:.1} rebases={} rebuilds={}->{} post_stable={}",
        final_st.position.x,
        rebase_events,
        rebuilds_before,
        world.rebuild_count(),
        settled
    );
}

fn cleanup_and_recreate() {
    {
        let mut world = JoltWorld::create().expect("create A");
        let scene = SceneDesc {
            boxes: vec![floor_box(-0.5)],
            spheres: vec![sphere_at(Vec3f64::new(0.0, 2.0, 0.0), 0.5, 1.0)],
            gravity: 9.81,
            scene_revision: 7,
        };
        world
            .rebuild_scene(&scene, scene.spheres[0].center)
            .expect("rebuild A");
        world.step(1.0 / 60.0, 1).expect("step A");
        drop(world);
    }
    let mut world = JoltWorld::create().expect("create B after drop");
    let scene = SceneDesc {
        boxes: vec![floor_box(-0.5)],
        spheres: vec![sphere_at(Vec3f64::new(0.0, 3.0, 0.0), 0.5, 1.0)],
        gravity: 9.81,
        scene_revision: 8,
    };
    world
        .rebuild_scene(&scene, scene.spheres[0].center)
        .expect("rebuild B");
    for _ in 0..60 {
        world.step(1.0 / 60.0, 1).expect("step B");
    }
    let y = world.sphere_state(0).position.y;
    assert!(y < 2.5, "recreated world must simulate, y={y}");
    println!("pass cleanup_and_recreate y={y:.4}");
}

fn invalid_dt_rejected() {
    let mut world = JoltWorld::create().expect("create");
    let scene = SceneDesc {
        boxes: vec![],
        spheres: vec![sphere_at(Vec3f64::new(0.0, 1.0, 0.0), 0.5, 1.0)],
        gravity: 0.0,
        scene_revision: 9,
    };
    world
        .rebuild_scene(&scene, scene.spheres[0].center)
        .expect("rebuild");
    assert!(world.step(0.0, 1).is_err());
    assert!(world.step(-1.0, 1).is_err());
    assert!(world.step(f32::NAN, 1).is_err());
    assert!(world.step_scene(&scene, 0.0, 1).is_err());
    println!("pass invalid_dt_rejected");
}
