use super::uniforms::{write_uniforms, FrameState, ViewState};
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
}
use crate::constants::{scene_abi, MAX_SPHERES, UNIFORM_BUFFER_SIZE};
use crate::scene::{pack_scene_gpu, SphereInstance};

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
    assert_eq!(
        &words[abi::ORBITAL_FRAME..abi::ORBITAL_DETAIL + 4],
        &[0.0; 8]
    );
}

#[test]
#[should_panic]
fn truncated_uniform_packet_rejects_in_all_profiles() {
    let view = ViewState {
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
