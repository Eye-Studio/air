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
    if magnitude >= usize::MAX as f32 {
        return Err("Indexed shadow BVH tri count exceeds representable range");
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
    if word >= usize::MAX as f32 {
        return Err(format!("Indexed shadow BVH {label} exceeds representable range"));
    }
    Ok(word as usize)
}

fn parse_nonnegative_header_usize(word: f32, label: &str) -> Result<usize, String> {
    if !word.is_finite() || word < 0.0 || word != word.floor() {
        return Err(format!(
            "Indexed shadow BVH {label} must be a nonnegative exact integer"
        ));
    }
    if word >= usize::MAX as f32 {
        return Err(format!("Indexed shadow BVH {label} exceeds representable range"));
    }
    Ok(word as usize)
}

fn reject_dimension_counts_beyond_packet(
    packet_len: usize,
    node_count: usize,
    vertex_count: usize,
    tri_count: usize,
) -> Result<(), String> {
    let Some(tail) = packet_len.checked_sub(9) else {
        return Err("Indexed shadow BVH packet shorter than header".into());
    };
    if node_count > tail / 8 {
        return Err("Indexed shadow BVH dimensions exceed packet length".into());
    }
    if vertex_count > tail / 3 {
        return Err("Indexed shadow BVH dimensions exceed packet length".into());
    }
    if tri_count > tail / 3 {
        return Err("Indexed shadow BVH dimensions exceed packet length".into());
    }
    Ok(())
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
    reject_dimension_counts_beyond_packet(packet.len(), node_count, vertex_count, tri_count)?;
    let aabb_base = parse_nonnegative_header_usize(packet[4], "AABB base offset")?;
    let render_base = parse_nonnegative_header_usize(packet[5], "render base offset")?;
    let escape_base = parse_nonnegative_header_usize(packet[6], "escape base offset")?;
    let leaf_base = parse_nonnegative_header_usize(packet[7], "leaf base offset")?;
    let indices_base = parse_nonnegative_header_usize(packet[8], "indices base offset")?;
    let header_words = 9_usize;
    let expected_aabb = header_words;
    let expected_render = expected_aabb
        .checked_add(
            node_count
                .checked_mul(6)
                .ok_or("Indexed shadow BVH layout size overflow")?,
        )
        .ok_or("Indexed shadow BVH layout size overflow")?;
    let expected_escape = expected_render
        .checked_add(
            vertex_count
                .checked_mul(3)
                .ok_or("Indexed shadow BVH layout size overflow")?,
        )
        .ok_or("Indexed shadow BVH layout size overflow")?;
    let expected_leaf = expected_escape
        .checked_add(node_count)
        .ok_or("Indexed shadow BVH layout size overflow")?;
    let expected_indices = expected_leaf
        .checked_add(node_count)
        .ok_or("Indexed shadow BVH layout size overflow")?;
    let expected_words = expected_indices
        .checked_add(
            tri_count
                .checked_mul(3)
                .ok_or("Indexed shadow BVH layout size overflow")?,
        )
        .ok_or("Indexed shadow BVH layout size overflow")?;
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
