//! Ignored offscreen Vulkan proof: shared GPU refit vs native CPU refit.
//! Not production integration, FPS, or ordinary renderer acceptance.
use super::CharacterShadowRefitPass;
use crate::{
    character::{bvh::Bvh, frame, pose::Pose, Character},
    math::Vec3,
};

fn assert_packet_valid(plan_topology: &[f32], gpu: &[f32], cpu: &[f32], node_count: usize, tri_count: usize) {
    assert_eq!(gpu.len(), cpu.len());
    assert!(gpu.iter().all(|v| v.is_finite()), "GPU packet has non-finite values");
    assert!(cpu.iter().all(|v| v.is_finite()), "CPU packet has non-finite values");
    let base = node_count * 8;
    // The GPU may contract floating-point operations differently from the CPU.
    let close = |a: f32, b: f32| (a - b).abs() <= 1e-5;
    for i in 0..node_count {
        let g = i * 8;
        assert_eq!(gpu[g + 3], plan_topology[g + 3], "topology escape changed at node {i}");
        assert_eq!(gpu[g + 7], plan_topology[g + 7], "topology triangle changed at node {i}");
        assert_eq!(gpu[g + 3], cpu[g + 3], "escape mismatch at node {i}");
        assert_eq!(gpu[g + 7], cpu[g + 7], "triangle tag mismatch at node {i}");
        for k in 0..3 {
            assert!(gpu[g + k] <= gpu[g + 4 + k], "invalid bounds at node {i} axis {k}");
            assert!(close(gpu[g + k], cpu[g + k]));
            assert!(close(gpu[g + 4 + k], cpu[g + 4 + k]));
            if gpu[g + 7] >= 0.0 {
                let tri = base + gpu[g + 7] as usize * 16;
                for v in 0..3 {
                    let p = gpu[tri + v * 3 + k];
                    assert!(gpu[g + k] <= p && p <= gpu[g + 4 + k]);
                }
            }
        }
    }
    for t in 0..tri_count {
        let o = base + t * 16;
        for k in 0..9 {
            assert!(close(gpu[o + k], cpu[o + k]), "tri {t} coordinate {k} mismatch");
        }
        for k in 9..16 {
            assert_eq!(
                gpu[o + k].to_bits(),
                cpu[o + k].to_bits(),
                "tri {t} float {k} GPU/CPU mismatch"
            );
        }
    }
}

/// Fail-closed publication: inverted root AABB, resident escape/triangle topology.
fn assert_publication_revoked(plan_topology: &[f32], gpu: &[f32], node_count: usize) {
    assert!(gpu.len() >= 8, "packet too small for root revoke");
    assert!(
        gpu[0] > gpu[4] || gpu[1] > gpu[5] || gpu[2] > gpu[6],
        "nonzero status must invert root AABB so consumers miss"
    );
    for i in 0..node_count {
        let g = i * 8;
        assert_eq!(gpu[g + 3], plan_topology[g + 3], "revoke must not rewrite escape at {i}");
        assert_eq!(gpu[g + 7], plan_topology[g + 7], "revoke must not rewrite triangle at {i}");
    }
}

#[test]
#[ignore = "Offscreen Vulkan shared character-shadow-refit vs CPU; AIR_GPU_BACKEND=vulkan"]
fn authored_astronaut_gpu_refit_matches_cpu_at_two_camera_relative_transforms() {
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan for this offscreen proof"),
    };
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: backend,
        ..wgpu::InstanceDescriptor::from_env_or_default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("Vulkan adapter");
    println!("Character shadow refit proof: {:?}", adapter.get_info());
    let (device, queue) =
        pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor::default(), None))
            .unwrap();

    let mesh = Character::load(
        &crate::gfx::textures::project_root().join("assets/character/baked-v5"),
    )
    .expect("authored baked-v5");
    let vertex_count = mesh.positions.len() / 3;
    let tri_count = mesh.indices.len() / 3;
    assert_eq!(vertex_count, 65_691, "authored astronaut vertex contract");
    assert_eq!(tri_count, 94_800, "authored astronaut triangle contract");

    let mut pose = Pose::new(&mesh);
    pose.sample(&mesh, "idle", 0.37, true).unwrap();
    let mut positions = Vec::new();
    let mut normals = Vec::new();
    pose.positions_and_normals(&mesh, &mut positions, &mut normals);

    let mut bvh = Bvh::new(&mesh.positions, &mesh.indices);
    let plan = bvh
        .gpu_refit_plan(vertex_count)
        .expect("static metadata from native Bvh");
    assert_eq!(plan.node_count as usize, tri_count * 2 - 1);
    assert!(!plan.levels.is_empty());
    assert_eq!(plan.metadata.len(), tri_count * 4 + (plan.node_count as usize - tri_count));

    let pass = pollster::block_on(CharacterShadowRefitPass::new(&device)).unwrap();

    let eye = Vec3::new(0., 1.6, 4.);
    let up = Vec3::new(0., 1., 0.);
    let transforms = [
        (
            "front-anchor",
            frame::model(
                Vec3::new(0., 0., 0.),
                eye,
                up,
                Vec3::new(0., 0., -1.),
            )
            .unwrap(),
        ),
        (
            "yaw-offset-anchor",
            frame::model(
                Vec3::new(1.25, 0.05, -0.75),
                eye.add(Vec3::new(0.5, 0.1, -0.25)),
                up,
                Vec3::new(0.35, 0., -0.94).normalize(),
            )
            .unwrap(),
        ),
    ];

    let mut invalid_model = transforms[0].1;
    invalid_model[0] = f32::NAN;
    assert!(pass
        .execute(&device, &queue, &plan, &positions, &mesh.uvs, &invalid_model)
        .is_err());

    let mut overflow_model = transforms[0].1;
    overflow_model[0] = 4.0;
    let mut overflow_positions = positions.clone();
    overflow_positions[0][0] = f32::MAX;
    let rejected = pass
        .execute(&device, &queue, &plan, &overflow_positions, &mesh.uvs, &overflow_model)
        .expect("finite inputs pass the probe's host validation");
    assert_ne!(rejected.status, 0, "overflowed GPU output must be rejected");
    assert_publication_revoked(&plan.topology, &rejected.output, plan.node_count as usize);
    println!("PASS negative: nonzero status revoked root AABB; topology escape/triangle retained");

    // Recovery: topology stayed resident; next finite encode must republish valid bounds.
    bvh.refit(&positions, &mesh.uvs, &transforms[0].1);
    let recovered_cpu = bvh.data.clone();
    let recovered = pass
        .execute(&device, &queue, &plan, &positions, &mesh.uvs, &transforms[0].1)
        .expect("recovery after revoke must admit finite inputs");
    assert_eq!(recovered.status, 0, "recovery frame status must clear");
    assert_packet_valid(
        &plan.topology,
        &recovered.output,
        &recovered_cpu,
        plan.node_count as usize,
        plan.tri_count as usize,
    );
    println!("PASS recovery: status=0 and packet matches CPU after prior revoke");

    for (name, model) in transforms {
        bvh.refit(&positions, &mesh.uvs, &model);
        let cpu = bvh.data.clone();
        let gpu = pass
            .execute(&device, &queue, &plan, &positions, &mesh.uvs, &model)
            .unwrap();
        assert_eq!(
            gpu.status, 0,
            "{name}: fail-closed status must stay zero for finite inputs"
        );
        assert_packet_valid(
            &plan.topology,
            &gpu.output,
            &cpu,
            plan.node_count as usize,
            plan.tri_count as usize,
        );
        println!(
            "PASS {name}: GPU/CPU coordinates within tolerance, exact topology/UV, status=0, nodes={}, tris={}",
            plan.node_count, plan.tri_count
        );
    }
    println!(
        "PASS native shared character-shadow-refit Vulkan proof on authored astronaut; \
         not production consumer/renderer-default/FPS acceptance"
    );
}
