use super::uniforms::{write_uniforms, FrameState, ViewState};

#[test]
fn stochastic_sample_tick_preserves_abi_and_previous_basis() {
    use super::uniforms::PostCameraState;
    let view = ViewState {
        orbital_coordinates: None, ray_y_sign: -1., coverage_sample_index: 0,
        resolution_width: 64., resolution_height: 64., eye_offset_x: 0.,
        cam_pos: [0.; 3], cam_yaw: 0., cam_pitch: 0., cam_roll: 0.,
        body_center: [0.; 3], camera_height: 0., render_origin: [0.; 3],
        cam_forward: None, cam_right: None, cam_up: None,
    };
    let previous = PostCameraState {
        fov: 60., ray_y_sign: -1., cam_pos: [1., 2., 3.],
        cam_forward: [0., 0., 1.], cam_right: [1., 0., 0.], cam_up: [0., 1., 0.],
    };
    for has_previous in [false, true] {
        let mut frame = FrameState { previous_camera: has_previous.then(|| previous.clone()), ..Default::default() };
        let mut baseline = vec![0.; crate::constants::UNIFORM_BUFFER_SIZE / 4];
        write_uniforms(&mut baseline, &frame, &view);
        assert_eq!(baseline[123], 0.);
        for tick in [1, 2, 0x00ff_ffff] {
            frame.stochastic_sample_tick = tick;
            let mut actual = baseline.clone();
            write_uniforms(&mut actual, &frame, &view);
            assert_eq!(actual[123], tick as f32);
            actual[123] = 0.;
            assert_eq!(actual, baseline);
        }
    }
}

#[test]
fn completed_optics_only_suppresses_post_dof_without_mutating_frame_or_metadata() {
    use super::uniforms::{write_post_uniforms, PostCameraState, PostDofInput};
    use crate::constants::post_abi as abi;
    let camera = PostCameraState { fov: 60., ray_y_sign: -1., cam_pos: [0.; 3],
        cam_forward: [0., 0., 1.], cam_right: [1., 0., 0.], cam_up: [0., 1., 0.] };
    for mode in [0., 1., 2., 3.] {
        let frame = FrameState { dof_mode: mode, frame_alpha: 0.25, motion_blur_amount: 0.7, ..Default::default() };
        let mut sharp = vec![f32::NAN; abi::FLOATS];
        let mut resolved = sharp.clone();
        write_post_uniforms(&mut sharp, 63., 80., &frame, &camera, &camera, false, PostDofInput::Sharp);
        write_post_uniforms(&mut resolved, 63., 80., &frame, &camera, &camera, false, PostDofInput::Defocused);
        assert_eq!(frame.dof_mode, mode);
        for i in 0..abi::FLOATS {
            assert_eq!(resolved[i], if i == abi::DOF_MODE { 0. } else { sharp[i] }, "post slot {i}");
        }
        assert_eq!(sharp[abi::DOF_MODE], mode);
    }
}
#[test]
fn solver_settings_survive_scene_presets_and_gate_optional_indirect() {
    use super::pro_frame::FrameOptions;
    use crate::settings::{RenderSolver, Settings};
    let mut settings = Settings::default();
    let mut frame = FrameState::default();
    assert_eq!(settings.render_solver, RenderSolver::Ray);
    assert_eq!(Settings::lab_defaults().render_solver, RenderSolver::Ray);
    for lab in [false, true] {
        for solver in [RenderSolver::Path, RenderSolver::Ray, RenderSolver::Path] {
            settings.render_solver = solver;
            if lab {
                frame.apply_lab_scene();
            } else {
                frame.apply_planet_scene();
            }
            frame.apply_solver_settings(&settings);
            assert_eq!(
                frame.render_solver_mode,
                if solver == RenderSolver::Path { 1. } else { 0. }
            );
            for lines in [0., 1., 2.] {
                frame.line_light_count = lines;
                assert_eq!(
                    FrameOptions::from_frame(&frame).indirect,
                    solver == RenderSolver::Path && lines == 0.
                );
            }
        }
    }
}
#[test]
fn atmosphere_thickness_matches_production_browser_dimensionless_default() {
    let output = std::process::Command::new("node")
        .arg(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tools/atmosphere-settings-reference.mjs"
        ))
        .output()
        .expect("Node atmosphere settings oracle");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let browser: f32 = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(
        crate::settings::Settings::default().atmosphere_thickness,
        browser
    );
    let mut frame = FrameState::default();
    assert_eq!(frame.atmosphere_thickness, browser);
    frame.apply_lab_scene();
    frame.apply_planet_scene();
    assert_eq!(frame.atmosphere_thickness, browser);
    assert!(
        (0.1..=2.).contains(&browser),
        "Must pack a scale, not meters"
    );
}

#[test]
fn live_atmosphere_settings_preserve_dimensionless_units_and_lab_transition() {
    let mut frame = FrameState::default();
    for scale in [0.1, 0.5, 1., 2.] {
        let settings = crate::settings::Settings {
            atmosphere_thickness: scale,
            atmosphere_density: 0.75,
            enable_atmosphere: true,
            ..Default::default()
        };
        frame.apply_lab_scene();
        frame.apply_planet_scene();
        frame.apply_atmosphere_settings(&settings);
        assert_eq!(frame.atmosphere_thickness, scale);
        assert_eq!(frame.atmosphere_density, 0.75);
        assert_eq!(frame.enable_atmosphere, 1.);
    }
    frame.apply_atmosphere_settings(&crate::settings::Settings::lab_defaults());
    assert_eq!(frame.enable_atmosphere, 0.);
    assert_eq!(frame.atmosphere_thickness, 1.);
}
#[path = "fixtures/uniforms-before-scene-abi.rs"]
mod legacy;

#[test]
fn existing_uniform_fields_match_frozen_writer_bit_for_bit() {
    let frame = FrameState {
        time: 42.25,
        sphere_count: 7.0,
        box_count: 3.0,
        line_light_count: 2.0,
        character_tri_count: 127.0,
        gravity_body_radius: 6_371_000.0,
        cloud_layer: [1.0, 1800.0, 12000.0, 0.55],
        terrain_tile: [2.0, 3.0, 4.0, 5.0],
        sun_dir: [0.25, 0.5, 0.75],
        light_color: [0.3, 0.6, 0.9],
        player_light_pos: [11.0, 12.0, 13.0],
        player_light_dir: [0.1, 0.2, 0.3],
        player_light_color: [0.8, 0.7, 0.6],
        ..Default::default()
    };
    let mut view = ViewState {
        orbital_coordinates: None,
        ray_y_sign: 1.0,
        coverage_sample_index: 0,
        resolution_width: 321.0,
        resolution_height: 181.0,
        eye_offset_x: 0.1,
        cam_pos: [1.0, 2.0, 3.0],
        cam_yaw: 32.0,
        cam_pitch: -17.0,
        cam_roll: 11.0,
        body_center: [10.0, -6_371_000.0, 30.0],
        camera_height: 2.25,
        render_origin: [100.0, 200.0, 300.0],
        cam_forward: Some([0.1, 0.2, -0.9]),
        cam_right: Some([0.9, 0.1, 0.2]),
        cam_up: Some([0.2, 0.9, 0.1]),
    };
    for explicit_basis in [true, false] {
        if !explicit_basis {
            view.cam_forward = None;
            view.cam_right = None;
            view.cam_up = None;
        }
        let mut old = vec![f32::NAN; 100];
        let mut current = vec![f32::NAN; UNIFORM_BUFFER_SIZE / 4];
        legacy::write_uniforms(&mut old, &frame, &view);
        write_uniforms(&mut current, &frame, &view);
        for i in 0..100 {
            assert_eq!(
                old[i].to_bits(),
                current[i].to_bits(),
                "old uniform word{i}"
            );
        }
    }
    let mut active = frame;
    active.character_bvh_nodes = 189599;
    active.previous_camera = Some(super::uniforms::PostCameraState {
        fov: 77.,
        ray_y_sign: -1.,
        cam_pos: [-0.5, 0.25, 1.],
        cam_forward: [0., 0., 1.],
        cam_right: [1., 0., 0.],
        cam_up: [0., 1., 0.],
    });
    let mut current = vec![0.; UNIFORM_BUFFER_SIZE / 4];
    write_uniforms(&mut current, &active, &view);
    use scene_abi::frame_uniforms as abi;
    assert_eq!(
        &current[abi::LAB_MATERIAL_PARAMS + 2..abi::LAB_MATERIAL_PARAMS + 4],
        &[-189599., 1516792.]
    );
    assert_eq!(
        &current[abi::PREV_CAM_POS_FOV..abi::PREV_CAM_POS_FOV + 4],
        &[-0.5, 0.25, 1., 77.]
    );
    assert_eq!(
        &current[abi::PREV_CAM_FORWARD..abi::PREV_CAM_FORWARD + 4],
        &[0., 0., 1., 1.]
    );
    assert_eq!(
        &current[abi::PREV_CAM_RIGHT..abi::PREV_CAM_RIGHT + 4],
        &[1., 0., 0., -1.]
    );
}
use crate::constants::{scene_abi, MAX_SPHERES, UNIFORM_BUFFER_SIZE};
use crate::scene::{pack_scene_gpu, SphereInstance};

#[test]
fn orbital_coordinates_match_browser_policy_and_keep_local_precision() {
    use super::uniforms::OrbitalCoordinates;
    use crate::math::Vec3;
    let axis = OrbitalCoordinates::from_body_relative(Vec3::new(0.0, 1002.0, 0.0), 1000.0);
    assert_eq!(axis.frame, [1.0, 0.0, -201000.0, 1002.0]);
    assert_eq!(axis.detail, [0.0, 24.0, 3.0]);
    let radius = 6_371_000.0;
    for delta in [-0.001, 0.001, 0.123, 125.125] {
        let ring = OrbitalCoordinates::from_body_relative(
            Vec3::new(radius + 200_000.0 + delta, 0.25, 0.0),
            radius,
        );
        assert!(
            (ring.frame[2] as f64 - delta).abs() < 0.00001,
            "Lost local radial detail {delta}"
        );
        assert_eq!(&ring.frame[..2], &[1.0, 0.0]);
        assert_eq!(ring.frame[3], 0.25);
    }
    let negative_arc = OrbitalCoordinates::from_body_relative(Vec3::new(10.0, 20.0, -30.0), radius);
    let arc = (-30.0f64).atan2(10.0) * (radius + 200_000.0);
    assert_eq!(
        negative_arc.detail[0],
        (((arc % 100.0) + 100.0) % 100.0) as f32
    );
    assert!((0.0..100.0).contains(&negative_arc.detail[0]));
}

#[test]
fn post_uniforms_include_shared_rect_projection_and_previous_fov() {
    use super::uniforms::{write_post_uniforms, PostCameraState};
    use crate::constants::post_abi as abi;
    assert_eq!(abi::SIZE_BYTES, 208);
    let camera = PostCameraState {
        fov: 60.0,
        ray_y_sign: 1.0,
        cam_pos: [1.0, 2.0, 3.0],
        cam_forward: [0.0, 0.0, 1.0],
        cam_right: [1.0, 0.0, 0.0],
        cam_up: [0.0, 1.0, 0.0],
    };
    let mut previous = camera.clone();
    previous.fov = 40.0;
    let mut words = vec![f32::NAN; abi::FLOATS];
    write_post_uniforms(
        &mut words,
        17.0,
        9.0,
        &FrameState::default(),
        &camera,
        &previous,
        true,
        super::uniforms::PostDofInput::Sharp,
    );
    assert!(words.iter().all(|v| v.is_finite()));
    assert_eq!(
        &words[abi::VIEW_RECT..abi::VIEW_RECT + 4],
        &[0.0, 0.0, 17.0, 9.0]
    );
    assert_eq!(words[abi::PREVIOUS_FOV], 40.0);
    assert_eq!(words[abi::RAY_Y_SIGN], 1.0);
    assert_eq!(words[abi::RESET_ACCUM], 1.0);
    assert_eq!(&words[abi::CAM_POS..abi::CAM_POS + 3], &camera.cam_pos);
}

fn sphere(center: [f32; 3], radius: f32) -> SphereInstance {
    SphereInstance {
        center,
        radius,
        color: [0.2, 0.4, 0.6],
        reflectivity: 0.75,
        roughness: 0.25,
        emission: 2.0,
    }
}

#[test]
fn sphere_packet_stride_and_rebasing_include_invalid_history() {
    let source = pack_scene_gpu(
        &[
            sphere([1.0, 2.0, 3.0], 4.0),
            sphere([11.0, 12.0, 13.0], 14.0),
        ],
        &[],
        &[],
    );
    assert_eq!(
        source.sphere_data.len(),
        MAX_SPHERES * scene_abi::sphere::FLOATS
    );
    assert_eq!(scene_abi::sphere::STRIDE_BYTES, 64);
    let shifted = source.shifted_by([100.0, -200.0, 300.0]);
    for (i, center) in [[101.0, -198.0, 303.0], [111.0, -188.0, 313.0]]
        .iter()
        .enumerate()
    {
        let start = i * scene_abi::sphere::FLOATS;
        for field in [
            scene_abi::sphere::CENTER_RADIUS,
            scene_abi::sphere::PREV_CENTER_PAD,
        ] {
            assert_eq!(
                &shifted.sphere_data[start + field..start + field + 3],
                center
            );
        }
        assert_eq!(
            shifted.sphere_data[start + scene_abi::sphere::PREV_CENTER_PAD + 3],
            0.0
        );
        assert_eq!(
            shifted.sphere_data[start + scene_abi::sphere::CENTER_RADIUS + 3],
            4.0 + 10.0 * i as f32
        );
    }
    assert_eq!(&source.sphere_data[..4], &[1.0, 2.0, 3.0, 4.0]);
}

#[test]
fn frame_packet_initializes_the_entire_shared_layout_without_fake_motion() {
    use scene_abi::frame_uniforms as abi;
    assert_eq!(UNIFORM_BUFFER_SIZE, 496);
    let frame = FrameState::default();
    let view = ViewState {
        orbital_coordinates: None,
        ray_y_sign: 1.0,
        coverage_sample_index: 0,
        resolution_width: 320.0,
        resolution_height: 180.0,
        eye_offset_x: 0.0,
        cam_pos: [1.0, 2.0, 3.0],
        cam_yaw: 0.0,
        cam_pitch: 0.0,
        cam_roll: 0.0,
        body_center: [0.0, -6_371_000.0, 0.0],
        camera_height: 2.0,
        render_origin: [100.0, 200.0, 300.0],
        cam_forward: Some([0.0, 0.0, -1.0]),
        cam_right: Some([1.0, 0.0, 0.0]),
        cam_up: Some([0.0, 1.0, 0.0]),
    };
    let mut words = vec![f32::NAN; UNIFORM_BUFFER_SIZE / 4];
    write_uniforms(&mut words, &frame, &view);
    assert!(words.iter().all(|word| word.is_finite()));
    assert_eq!(
        &words[abi::RESOLUTION_EYE_TIME..abi::RESOLUTION_EYE_TIME + 2],
        &[320.0, 180.0]
    );
    assert_eq!(
        &words[abi::PREV_CAM_POS_FOV..abi::PREV_CAM_POS_FOV + 3],
        &view.cam_pos
    );
    assert_eq!(words[abi::PREV_CAM_FORWARD + 3], 0.0);
    assert_eq!(words[abi::PREV_CAM_RIGHT + 3], 1.0);
    assert!(words[abi::ORBITAL_FRAME..abi::ORBITAL_FRAME + 2]
        .iter()
        .any(|v| *v != 0.0));
    assert_eq!(
        &words[abi::ORBITAL_DETAIL + 1..abi::ORBITAL_DETAIL + 4],
        &[24.0, 3.0, 0.0]
    );
}

#[test]
#[should_panic]
fn truncated_uniform_packet_rejects_in_all_profiles() {
    let view = ViewState {
        orbital_coordinates: None,
        ray_y_sign: 1.0,
        coverage_sample_index: 0,
        resolution_width: 1.0,
        resolution_height: 1.0,
        eye_offset_x: 0.0,
        cam_pos: [0.0; 3],
        cam_yaw: 0.0,
        cam_pitch: 0.0,
        cam_roll: 0.0,
        body_center: [0.0; 3],
        camera_height: 0.0,
        render_origin: [0.0; 3],
        cam_forward: None,
        cam_right: None,
        cam_up: None,
    };
    write_uniforms(&mut vec![0.0; 100], &FrameState::default(), &view);
}
