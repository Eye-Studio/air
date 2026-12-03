//! GPU resident indexed shadow BVH owner tests (character harness); gfx crate graph only.

use super::scene_buffers::ResidentIndexedShadowBvhOwner;
use super::scene_buffers::indexed_shadow_bvh_abi::{
    parse_indexed_shadow_bvh_layout, INDEXED_SHADOW_BVH_TAG,
};
use crate::character::bvh::indexed_bvh_query_harness::{
    harness_build_indexed, harness_layered_mesh, harness_pack_indexed_shared,
    harness_refit_indexed, harness_fill_indexed_dynamic_contiguous,
};
use crate::character::bvh::Bvh;

fn toy_packet() -> Vec<f32> {
    let (_flat, positions, uvs, indices) = harness_layered_mesh();
    let legacy = Bvh::new(&_flat, &indices);
    let mut indexed = harness_build_indexed(&legacy);
    harness_refit_indexed(&mut indexed, &positions, &uvs, &[1.; 16]);
    harness_pack_indexed_shared(&indexed)
}

#[test]
fn direct_dynamic_upload_rejects_token_stale_length_and_nonfinite() {
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor::default());
    let adapter = pollster::block_on(instance.request_adapter(&Default::default())).unwrap();
    let (device, queue) =
        pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor::default(), None))
            .unwrap();
    let (_flat, positions, uvs, indices) = harness_layered_mesh();
    let legacy = Bvh::new(&_flat, &indices);
    let mut indexed = harness_build_indexed(&legacy);
    harness_refit_indexed(&mut indexed, &positions, &uvs, &[1.; 16]);
    let packet = harness_pack_indexed_shared(&indexed);
    let mut owner = ResidentIndexedShadowBvhOwner::new(device);
    let token = owner.owner_token().clone();
    assert!(owner.upload_dynamic_direct(&queue, &token).is_err());
    owner.seed(&queue, &packet).expect("seed");
    assert!(owner.upload_dynamic_direct(&queue, &token).is_err());
    let token = owner.owner_token().clone();
    assert!(owner.upload_dynamic(&queue, &token, &packet).is_ok());
    let staging = owner.dynamic_staging_mut();
    harness_fill_indexed_dynamic_contiguous(&indexed, staging).unwrap();
    assert!(owner
        .upload_dynamic_direct(&queue, &std::sync::Arc::new(()))
        .is_err());
    owner.dynamic_staging_mut()[0] = f32::NAN;
    assert!(owner.upload_dynamic_direct(&queue, &token).is_err());
    owner.invalidate();
    assert!(owner.upload_dynamic_direct(&queue, &token).is_err());
    owner.seed(&queue, &packet).expect("reseed");
    assert!(owner.upload_dynamic_direct(&queue, &token).is_err());
}

#[test]
fn layout_rejects_short_packet_and_abi_drift() {
    assert!(parse_indexed_shadow_bvh_layout(&[1.0; 4]).is_err());
    let packet = toy_packet();
    assert_eq!(packet[0].to_bits(), INDEXED_SHADOW_BVH_TAG.to_bits());
    assert!(packet[3] < 0.0);
    let layout = parse_indexed_shadow_bvh_layout(&packet).unwrap();
    let mut bad = packet.clone();
    bad[1] = 0.0;
    assert!(parse_indexed_shadow_bvh_layout(&bad).is_err());
    let mut bad = packet.clone();
    bad[3] = -(layout.tri_count as f32) + 0.5;
    assert!(parse_indexed_shadow_bvh_layout(&bad).is_err());
    let mut bad = packet.clone();
    bad[3] = layout.tri_count as f32;
    assert!(parse_indexed_shadow_bvh_layout(&bad).is_err());
    assert!(layout.topology_suffix_words > 0);
    assert!(layout.dynamic_words > 0);
    assert_eq!(layout.escape_base, layout.aabb_base + layout.dynamic_words);
}

#[test]
fn layout_rejects_huge_finite_node_count_before_layout_arithmetic() {
    let mut header = vec![0.0_f32; 9];
    header[0] = INDEXED_SHADOW_BVH_TAG;
    header[1] = 1.0e9;
    header[2] = 1.0;
    header[3] = -1.0;
    assert!(parse_indexed_shadow_bvh_layout(&header).is_err());
}

#[test]
fn layout_rejects_fractional_abi_offset_word() {
    let packet = toy_packet();
    let layout = parse_indexed_shadow_bvh_layout(&packet).unwrap();
    let mut bad = packet.clone();
    bad[4] = layout.aabb_base as f32 + 0.5;
    assert!(parse_indexed_shadow_bvh_layout(&bad).is_err());
}

#[test]
fn legacy_shadow_bvh_tag_word_zero_collision_stays_non_indexed() {
    let (_flat, positions, uvs, indices) = harness_layered_mesh();
    let mut legacy = Bvh::new(&_flat, &indices);
    legacy.refit(&positions, &uvs, &[1.; 16]);
    legacy.data[0] = INDEXED_SHADOW_BVH_TAG;
    assert!(
        legacy.data[3] > 0.0,
        "legacy root escape at word 3 must stay positive"
    );
    assert!(parse_indexed_shadow_bvh_layout(&legacy.data).is_err());
    let indexed_active = legacy.data[0] == INDEXED_SHADOW_BVH_TAG && legacy.data[3] < 0.0;
    assert!(!indexed_active);
}