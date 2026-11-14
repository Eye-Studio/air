//! Pure CPU bounded transport tile planner (no GPU / wgpu deps).
//!
//! Shared ABI: each tile packs 16 bytes of little-endian `u32` values
//! (`origin_x`, `origin_y`, `width`, `height`). Dynamic offsets are
//! multiples of `uniform_alignment`, with zero padding between records.
//! Scratch is one max-tile footprint and is reused only after all stages
//! and compose for a tile complete.

/// Hard upper bound on planned tile count. Rejects pathological enormous
/// allocations before any `Vec` growth (e.g. huge framebuffer × tiny tiles).
pub const MAX_TILE_COUNT: u32 = 1_000_000;

const TILE_PARAM_BYTES: u64 = 16;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TransportTile {
    pub origin: [u32; 2],
    pub extent: [u32; 2],
    pub dynamic_offset: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TilePlan {
    pub tiles: Vec<TransportTile>,
    pub parameter_bytes: Vec<u8>,
    pub scratch_bytes: u64,
}

fn is_power_of_two_u32(v: u32) -> bool {
    v != 0 && (v & (v - 1)) == 0
}

/// Plan row-major transport tiles for a framebuffer, admitting sizes against
/// device buffer / storage-binding limits before allocating plan storage.
pub fn plan(
    width: u32,
    height: u32,
    tile_extent: u32,
    record_stride: u64,
    uniform_alignment: u32,
    max_storage_binding: u64,
    max_buffer_size: u64,
) -> Result<TilePlan, String> {
    plan_memory(width, height, tile_extent, ScratchMemory::Records(record_stride),
        uniform_alignment, max_storage_binding, max_buffer_size)
}

#[derive(Clone, Copy)]
enum ScratchMemory {
    Records(u64),
    Fixed { bytes: u64, capacity: u32 },
}

/// Fixed bank allocation is independent of view size; capacity bounds each tile.
/// This is deliberately not represented as a fictitious per-pixel record stride.
pub fn plan_fixed(
    width: u32, height: u32, tile_extent: u32, fixed_bytes: u64, capacity: u32,
    uniform_alignment: u32, max_storage_binding: u64, max_buffer_size: u64,
) -> Result<TilePlan, String> {
    plan_memory(width, height, tile_extent, ScratchMemory::Fixed { bytes: fixed_bytes, capacity },
        uniform_alignment, max_storage_binding, max_buffer_size)
}

fn plan_memory(
    width: u32, height: u32, tile_extent: u32, memory: ScratchMemory,
    uniform_alignment: u32, max_storage_binding: u64, max_buffer_size: u64,
) -> Result<TilePlan, String> {
    if width == 0 || height == 0 {
        return Err("width and height must be non-zero".into());
    }
    match memory {
        ScratchMemory::Records(0) => return Err("record_stride must be non-zero".into()),
        ScratchMemory::Records(stride) if stride % 16 != 0 =>
            return Err("record_stride must be a multiple of 16".into()),
        ScratchMemory::Fixed { bytes, capacity } if bytes == 0 || bytes % 16 != 0 || capacity == 0 =>
            return Err("fixed binding must be non-zero, 16-byte aligned, with non-zero capacity".into()),
        _ => (),
    }
    if tile_extent < 1 || tile_extent > 128 {
        return Err("tile_extent must be in 1..=128".into());
    }
    if uniform_alignment < 16 || !is_power_of_two_u32(uniform_alignment) {
        return Err("uniform_alignment must be a power of two and >= 16".into());
    }

    // Tile grid counts (width/height already non-zero).
    let tiles_x = width
        .checked_add(tile_extent - 1)
        .ok_or_else(|| "tiles_x overflow".to_string())?
        / tile_extent;
    let tiles_y = height
        .checked_add(tile_extent - 1)
        .ok_or_else(|| "tiles_y overflow".to_string())?
        / tile_extent;
    let tile_count = tiles_x
        .checked_mul(tiles_y)
        .ok_or_else(|| "tile_count overflow".to_string())?;
    if tile_count == 0 {
        return Err("tile_count is zero".into());
    }
    if tile_count > MAX_TILE_COUNT {
        return Err(format!(
            "tile_count {tile_count} exceeds MAX_TILE_COUNT ({MAX_TILE_COUNT})"
        ));
    }

    let slot_stride = u64::from(uniform_alignment);
    // Slot holds the 16-byte ABI record; alignment >= 16 guarantees fit.
    debug_assert!(slot_stride >= TILE_PARAM_BYTES);

    let parameter_bytes_len = u64::from(tile_count)
        .checked_mul(slot_stride)
        .ok_or_else(|| "parameter_bytes length overflow".to_string())?;
    if parameter_bytes_len > max_buffer_size {
        return Err(format!(
            "parameter_bytes {parameter_bytes_len} exceeds max_buffer_size {max_buffer_size}"
        ));
    }

    // Last dynamic offset must fit in u32.
    let last_index = u64::from(tile_count - 1);
    let last_offset = last_index
        .checked_mul(slot_stride)
        .ok_or_else(|| "dynamic_offset overflow".to_string())?;
    if last_offset > u64::from(u32::MAX) {
        return Err("dynamic_offset exceeds u32::MAX".into());
    }

    let tile_w = width.min(tile_extent);
    let tile_h = height.min(tile_extent);
    let tile_pixels = u64::from(tile_w).checked_mul(u64::from(tile_h))
        .ok_or_else(|| "tile footprint overflow".to_string())?;
    let scratch_bytes = match memory {
        ScratchMemory::Records(stride) => tile_pixels.checked_mul(stride)
            .ok_or_else(|| "scratch_bytes overflow".to_string())?,
        ScratchMemory::Fixed { bytes, capacity } => {
            if tile_pixels > u64::from(capacity) {
                return Err("tile footprint exceeds fixed bank capacity".into());
            }
            bytes
        }
    };
    if scratch_bytes > max_storage_binding {
        return Err(format!(
            "scratch_bytes {scratch_bytes} exceeds max_storage_binding {max_storage_binding}"
        ));
    }
    if scratch_bytes > max_buffer_size {
        return Err(format!(
            "scratch_bytes {scratch_bytes} exceeds max_buffer_size {max_buffer_size}"
        ));
    }

    // All sizes admitted — allocate and fill.
    let parameter_len = usize::try_from(parameter_bytes_len)
        .map_err(|_| "parameter bytes exceed host address space")?;
    let mut parameter_bytes = vec![0u8; parameter_len];
    let mut tiles = Vec::with_capacity(tile_count as usize);

    let mut index: u32 = 0;
    let mut origin_y = 0u32;
    while origin_y < height {
        let extent_y = tile_extent.min(height - origin_y);
        let mut origin_x = 0u32;
        while origin_x < width {
            let extent_x = tile_extent.min(width - origin_x);
            let dynamic_offset = (u64::from(index) * slot_stride) as u32;
            let base = dynamic_offset as usize;
            parameter_bytes[base..base + 4].copy_from_slice(&origin_x.to_le_bytes());
            parameter_bytes[base + 4..base + 8].copy_from_slice(&origin_y.to_le_bytes());
            parameter_bytes[base + 8..base + 12].copy_from_slice(&extent_x.to_le_bytes());
            parameter_bytes[base + 12..base + 16].copy_from_slice(&extent_y.to_le_bytes());
            // Remaining bytes in the slot stay zero (padding).

            tiles.push(TransportTile {
                origin: [origin_x, origin_y],
                extent: [extent_x, extent_y],
                dynamic_offset,
            });
            index += 1;
            origin_x = origin_x
                .checked_add(tile_extent)
                .ok_or_else(|| "origin_x overflow while tiling".to_string())?;
        }
        origin_y = origin_y
            .checked_add(tile_extent)
            .ok_or_else(|| "origin_y overflow while tiling".to_string())?;
    }

    debug_assert_eq!(tiles.len() as u32, tile_count);

    Ok(TilePlan {
        tiles,
        parameter_bytes,
        scratch_bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const BIG: u64 = 1 << 30;

    fn plan_ok(
        width: u32,
        height: u32,
        tile_extent: u32,
        record_stride: u64,
        uniform_alignment: u32,
    ) -> TilePlan {
        plan(
            width,
            height,
            tile_extent,
            record_stride,
            uniform_alignment,
            BIG,
            BIG,
        )
        .expect("plan should succeed")
    }

    #[test]
    fn exact_partial_13x9_tile8() {
        let p = plan_ok(13, 9, 8, 16, 16);
        assert_eq!(p.tiles.len(), 4);
        assert_eq!(
            p.tiles[0],
            TransportTile {
                origin: [0, 0],
                extent: [8, 8],
                dynamic_offset: 0,
            }
        );
        assert_eq!(
            p.tiles[1],
            TransportTile {
                origin: [8, 0],
                extent: [5, 8],
                dynamic_offset: 16,
            }
        );
        assert_eq!(
            p.tiles[2],
            TransportTile {
                origin: [0, 8],
                extent: [8, 1],
                dynamic_offset: 32,
            }
        );
        assert_eq!(
            p.tiles[3],
            TransportTile {
                origin: [8, 8],
                extent: [5, 1],
                dynamic_offset: 48,
            }
        );
    }

    #[test]
    fn independent_coverage_no_overlap() {
        let width = 13u32;
        let height = 9u32;
        let p = plan_ok(width, height, 8, 32, 16);
        let mut covered = vec![0u8; (width * height) as usize];
        for t in &p.tiles {
            for y in t.origin[1]..t.origin[1] + t.extent[1] {
                for x in t.origin[0]..t.origin[0] + t.extent[0] {
                    let i = (y * width + x) as usize;
                    assert_eq!(covered[i], 0, "overlap at ({x},{y})");
                    covered[i] = 1;
                }
            }
        }
        assert!(covered.iter().all(|&c| c == 1), "incomplete coverage");
    }

    #[test]
    fn packed_parameters_and_alignment_zero_padding() {
        let p = plan_ok(13, 9, 8, 16, 256);
        assert_eq!(p.parameter_bytes.len(), 4 * 256);
        for (i, t) in p.tiles.iter().enumerate() {
            assert_eq!(t.dynamic_offset, (i as u32) * 256);
            let base = t.dynamic_offset as usize;
            let ox = u32::from_le_bytes(p.parameter_bytes[base..base + 4].try_into().unwrap());
            let oy = u32::from_le_bytes(p.parameter_bytes[base + 4..base + 8].try_into().unwrap());
            let ew = u32::from_le_bytes(p.parameter_bytes[base + 8..base + 12].try_into().unwrap());
            let eh =
                u32::from_le_bytes(p.parameter_bytes[base + 12..base + 16].try_into().unwrap());
            assert_eq!([ox, oy], t.origin);
            assert_eq!([ew, eh], t.extent);
            // Zero padding after the 16-byte ABI record within the slot.
            assert!(p.parameter_bytes[base + 16..base + 256]
                .iter()
                .all(|&b| b == 0));
        }
        // Tight alignment packs without interstitial padding.
        let tight = plan_ok(8, 8, 8, 16, 16);
        assert_eq!(tight.parameter_bytes.len(), 16);
        assert_eq!(tight.tiles[0].dynamic_offset, 0);
    }

    #[test]
    fn scratch_size_is_max_tile_footprint() {
        let p = plan_ok(13, 9, 8, 64, 16);
        // min(13,8)*min(9,8)*64 = 8*8*64
        assert_eq!(p.scratch_bytes, 8 * 8 * 64);
        let small = plan_ok(3, 5, 8, 16, 16);
        assert_eq!(small.scratch_bytes, 3 * 5 * 16);
    }

    #[test]
    fn rejects_zero_dims_stride_and_bad_alignment() {
        assert!(plan(0, 9, 8, 16, 16, BIG, BIG).is_err());
        assert!(plan(13, 0, 8, 16, 16, BIG, BIG).is_err());
        assert!(plan(13, 9, 8, 0, 16, BIG, BIG).is_err());
        assert!(plan(13, 9, 8, 15, 16, BIG, BIG).is_err());
        assert!(plan(13, 9, 0, 16, 16, BIG, BIG).is_err());
        assert!(plan(13, 9, 129, 16, 16, BIG, BIG).is_err());
        assert!(plan(13, 9, 8, 16, 8, BIG, BIG).is_err());
        assert!(plan(13, 9, 8, 16, 24, BIG, BIG).is_err());
    }

    #[test]
    fn overflow_and_admission_gates() {
        // Scratch exceeds storage binding.
        assert!(plan(64, 64, 64, 256, 16, 100, BIG).is_err());
        // Scratch exceeds max buffer size.
        assert!(plan(64, 64, 64, 256, 16, BIG, 100).is_err());
        // Parameter bytes exceed max buffer size (4 tiles * 256).
        assert!(plan(13, 9, 8, 16, 256, BIG, 100).is_err());
        // Tile-count bound: 2^16 x 2^16 with tile 1 => 2^32 tiles, overflow or bound.
        let err = plan(u32::MAX, u32::MAX, 1, 16, 16, BIG, BIG);
        assert!(err.is_err());
        // Explicit MAX_TILE_COUNT: 1001x1001 tile_extent=1 => 1_002_001 tiles.
        let over = plan(1001, 1001, 1, 16, 16, BIG, u64::MAX);
        assert!(over.is_err());
        let msg = over.unwrap_err();
        assert!(
            msg.contains("MAX_TILE_COUNT") || msg.contains("exceeds"),
            "unexpected: {msg}"
        );
        // Just under bound with generous limits still admits.
        let ok = plan(1000, 1000, 1, 16, 16, BIG, u64::MAX);
        assert!(ok.is_ok());
        assert_eq!(ok.unwrap().tiles.len(), 1_000_000);
    }

    #[test]
    fn dynamic_offset_u32_overflow_rejected() {
        // Many tiles with huge alignment so last offset exceeds u32::MAX.
        // tile_count = 3, alignment chosen so 2 * align > u32::MAX.
        // Use tile grid that yields >1 tile and align near 2^31.
        let align = 1u32 << 31; // 2^31, power of two, >= 16
                                // 2 tiles => last offset = 2^31, which equals... wait 1 * 2^31 = 2^31 which fits in u32.
                                // 3 tiles => last = 2 * 2^31 = 2^32, exceeds u32::MAX.
        let r = plan(3, 1, 1, 16, align, BIG, u64::MAX);
        assert!(r.is_err(), "expected dynamic_offset overflow");
    }
    #[test]
    fn fixed_bank_small_views_do_not_shrink_binding_or_change_tiling() {
        for (w,h) in [(65,45),(610,1356),(305,678)] {
            let fixed=plan_fixed(w,h,128,4_194_304,16_384,256,BIG,BIG).unwrap();
            let aos=plan_ok(w,h,128,256,256);
            assert_eq!(fixed.scratch_bytes,4_194_304);
            assert_eq!(fixed.tiles,aos.tiles);
            assert_eq!(fixed.parameter_bytes,aos.parameter_bytes);
        }
        let small=plan_fixed(65,45,128,4_194_304,16_384,256,BIG,BIG).unwrap();
        assert_eq!(small.tiles.len(),1);
        assert_eq!(small.tiles[0].extent,[65,45]);
        assert_ne!(small.scratch_bytes,plan_ok(65,45,128,256,256).scratch_bytes);
        let phone=plan_fixed(610,1356,128,4_194_304,16_384,256,BIG,BIG).unwrap();
        assert_eq!(phone.tiles.len(),55);
        assert_eq!(phone.tiles.last().unwrap().extent,[98,76]);
    }

    #[test]
    fn fixed_bank_rejects_capacity_limits_and_pathological_plans_before_allocation() {
        assert!(plan_fixed(128,128,128,4_194_304,16_383,256,BIG,BIG).is_err());
        assert!(plan_fixed(65,45,128,4_194_304,16_384,256,4_194_303,BIG).is_err());
        assert!(plan_fixed(65,45,128,4_194_304,16_384,256,BIG,4_194_303).is_err());
        for (bytes,cap) in [(0,16384),(15,16384),(16,0)] {
            assert!(plan_fixed(1,1,128,bytes,cap,256,BIG,BIG).is_err());
        }
        assert!(plan_fixed(1001,1001,1,16,1,16,BIG,u64::MAX).is_err());
        assert!(plan_fixed(u32::MAX,u32::MAX,128,16,16384,256,BIG,BIG).is_err());
        assert!(plan_fixed(3,1,1,16,1,1<<31,BIG,u64::MAX).is_err());
        assert!(plan_fixed(257,129,128,16,16384,256,BIG,6*256-1).is_err());
    }

}
