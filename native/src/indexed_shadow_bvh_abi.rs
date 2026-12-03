//! Indexed shadow BVH packet header codec and layout parse. No character or GPU dependencies.

/// Header word 0: indexed shadow BVH tag (1.0); disjoint from legacy root escape encoding.
pub const INDEXED_SHADOW_BVH_TAG: f32 = 1.0;

/// Header word 3 stores triangle count as a negative exact f32 (disjoint from legacy root escape > 0).
pub fn encode_indexed_shadow_bvh_tri_count(tri_count: usize) -> f32 {
    debug_assert!(tri_count > 0);
    -(tri_count as f32)
}

pub fn decode_indexed_shadow_bvh_tri_count(encoded: f32) -> Result<usize, &'static str> {
    if !encoded.is_finite() || encoded >= 0.0 {
        return Err("Indexed shadow BVH tri count must be negative encoded");
    }
    let magnitude = -encoded;
    if magnitude <= 0.0 || magnitude != magnitude.floor() {
        return Err("Indexed shadow BVH tri count must be a nonzero exact integer");
    }
    Ok(magnitude as usize)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct IndexedShadowBvhLayout {
    pub words: usize,
    pub node_count: usize,
    pub vertex_count: usize,
    pub tri_count: usize,
    pub aabb_base: usize,
    pub render_base: usize,
    pub escape_base: usize,
    pub dynamic_words: usize,
    pub topology_suffix_words: usize,
}

fn parse_positive_header_usize(word: f32, label: &str) -> Result<usize, String> {
    if !word.is_finite() || word <= 0.0 || word != word.floor() {
        return Err(format!("Indexed shadow BVH {label} must be a positive exact integer"));
    }
    Ok(word as usize)
}

pub fn parse_indexed_shadow_bvh_layout(packet: &[f32]) -> Result<IndexedShadowBvhLayout, String> {
    if packet.len() < 9 {
        return Err("Indexed shadow BVH packet shorter than header".into());
    }
    if packet[0].to_bits() != INDEXED_SHADOW_BVH_TAG.to_bits() {
        return Err("Indexed shadow BVH tag missing".into());
    }
    let node_count = parse_positive_header_usize(packet[1], "node count")?;
    let vertex_count = parse_positive_header_usize(packet[2], "vertex count")?;
    let tri_count = decode_indexed_shadow_bvh_tri_count(packet[3])
        .map_err(|error| error.to_string())?;
    let aabb_base = packet[4] as usize;
    let render_base = packet[5] as usize;
    let escape_base = packet[6] as usize;
    let leaf_base = packet[7] as usize;
    let indices_base = packet[8] as usize;
    let header_words = 9_usize;
    let expected_aabb = header_words;
    let expected_render = expected_aabb + node_count * 6;
    let expected_escape = expected_render + vertex_count * 3;
    let expected_leaf = expected_escape + node_count;
    let expected_indices = expected_leaf + node_count;
    let expected_words = expected_indices + tri_count * 3;
    if aabb_base != expected_aabb
        || render_base != expected_render
        || escape_base != expected_escape
        || leaf_base != expected_leaf
        || indices_base != expected_indices
    {
        return Err("Indexed shadow BVH ABI offsets do not match dimensions".into());
    }
    if packet.len() != expected_words {
        return Err("Indexed shadow BVH packet length mismatch".into());
    }
    Ok(IndexedShadowBvhLayout {
        words: expected_words,
        node_count,
        vertex_count,
        tri_count,
        aabb_base,
        render_base,
        escape_base,
        dynamic_words: escape_base - aabb_base,
        topology_suffix_words: expected_words - escape_base,
    })
}