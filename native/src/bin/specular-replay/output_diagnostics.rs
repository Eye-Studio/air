use serde_json::{json, Value};

const DETAIL_LIMIT: usize = 4096;

// Monotone half-word ordering, with -0 and +0 adjacent rather than collapsed.
fn ordered_half(word: u16) -> u16 {
    if word & 0x8000 != 0 {
        !word
    } else {
        word | 0x8000
    }
}

/// Diagnose tightly packed little-endian RGBA16F bytes without deciding acceptance.
/// Channels are numbered RGBA = 0..3; bounding-box maxima are inclusive.
/// Nonfinite counts include matching words; ULP buckets include finite mismatches only.
pub fn analyze_rgba16(
    expected: &[u8],
    actual: &[u8],
    width: u32,
    height: u32,
) -> Result<Value, String> {
    if width == 0 || height == 0 {
        return Err("RGBA16F dimensions must be nonzero".into());
    }
    let width = usize::try_from(width).map_err(|_| "RGBA16F width exceeds usize")?;
    let height = usize::try_from(height).map_err(|_| "RGBA16F height exceeds usize")?;
    let byte_len = width
        .checked_mul(height)
        .and_then(|pixels| pixels.checked_mul(8))
        .ok_or("RGBA16F byte extent overflow")?;
    if expected.len() != byte_len || actual.len() != byte_len {
        return Err(format!(
            "RGBA16F requires exactly {byte_len} bytes per slice; expected has {}, actual has {}",
            expected.len(),
            actual.len()
        ));
    }

    let mut mismatched_words = 0usize;
    let mut mismatched_pixels = 0usize;
    let mut channel_counts = [0usize; 4];
    let mut nonfinite_expected = 0usize;
    let mut nonfinite_actual = 0usize;
    let mut max_error = 0.0f64;
    let mut bbox: Option<[usize; 4]> = None;
    let mut ulp_buckets = [0usize; 5];
    let mut details = Vec::new();
    let mut last_mismatched_pixel = None;

    for (index, (expected_bytes, actual_bytes)) in expected
        .chunks_exact(2)
        .zip(actual.chunks_exact(2))
        .enumerate()
    {
        let expected_word = u16::from_le_bytes([expected_bytes[0], expected_bytes[1]]);
        let actual_word = u16::from_le_bytes([actual_bytes[0], actual_bytes[1]]);
        let expected_value = super::half(expected_word);
        let actual_value = super::half(actual_word);
        let expected_finite = expected_value.is_finite();
        let actual_finite = actual_value.is_finite();
        nonfinite_expected += usize::from(!expected_finite);
        nonfinite_actual += usize::from(!actual_finite);
        if expected_finite && actual_finite {
            max_error = max_error.max((f64::from(expected_value) - f64::from(actual_value)).abs());
        }
        if expected_word == actual_word {
            continue;
        }

        mismatched_words += 1;
        let pixel = index / 4;
        let channel = index % 4;
        let x = pixel % width;
        let y = pixel / width;
        channel_counts[channel] += 1;
        if last_mismatched_pixel != Some(pixel) {
            mismatched_pixels += 1;
            last_mismatched_pixel = Some(pixel);
        }
        match &mut bbox {
            Some(bounds) => {
                bounds[0] = bounds[0].min(x);
                bounds[1] = bounds[1].min(y);
                bounds[2] = bounds[2].max(x);
                bounds[3] = bounds[3].max(y);
            }
            None => bbox = Some([x, y, x, y]),
        }
        let ulp_distance = if expected_finite && actual_finite {
            let distance = ordered_half(expected_word).abs_diff(ordered_half(actual_word));
            let bucket = match distance {
                1 => 0,
                2 => 1,
                3..=7 => 2,
                8..=31 => 3,
                _ => 4,
            };
            ulp_buckets[bucket] += 1;
            Some(distance)
        } else {
            None
        };
        if details.len() < DETAIL_LIMIT {
            details.push(json!({
                "x": x,
                "y": y,
                "channel": channel,
                "expectedWord": expected_word,
                "actualWord": actual_word,
                "expectedValue": expected_finite.then_some(expected_value),
                "actualValue": actual_finite.then_some(actual_value),
                "ulpDistance": ulp_distance,
            }));
        }
    }

    Ok(json!({
        "totalHalfWords": byte_len / 2,
        "mismatchedHalfWords": mismatched_words,
        "mismatchedPixels": mismatched_pixels,
        "channelMismatchCounts": channel_counts,
        "nonfiniteExpectedHalfWords": nonfinite_expected,
        "nonfiniteActualHalfWords": nonfinite_actual,
        "maxFiniteAbsoluteError": max_error,
        "mismatchBoundingBox": bbox.map(|b| json!({
            "minX": b[0], "minY": b[1], "maxX": b[2], "maxY": b[3],
        })),
        "finiteMismatchUlpBuckets": {
            "1": ulp_buckets[0],
            "2": ulp_buckets[1],
            "3..7": ulp_buckets[2],
            "8..31": ulp_buckets[3],
            "32+": ulp_buckets[4],
        },
        "mismatches": details,
        "truncated": mismatched_words > DETAIL_LIMIT,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bytes(words: &[u16]) -> Vec<u8> {
        words.iter().flat_map(|word| word.to_le_bytes()).collect()
    }

    #[test]
    fn rejects_zero_overflow_and_nonexact_extents() {
        for (width, height) in [(0, 1), (1, 0), (0, 0)] {
            assert!(analyze_rgba16(&[], &[], width, height).is_err());
        }
        assert!(analyze_rgba16(&[], &[], u32::MAX, u32::MAX)
            .unwrap_err()
            .contains("overflow"));
        for (expected_len, actual_len) in [(0, 8), (7, 8), (9, 8), (8, 7), (8, 9)] {
            assert!(analyze_rgba16(&vec![0; expected_len], &vec![0; actual_len], 1, 1)
                .unwrap_err()
                .contains("exactly 8 bytes"));
        }
    }

    #[test]
    fn identical_image_has_empty_diagnostics() {
        let image = bytes(&[0, 0x8000, 1, 0x3c00]);
        let report = analyze_rgba16(&image, &image, 1, 1).unwrap();
        assert_eq!(report["totalHalfWords"], 4);
        assert_eq!(report["mismatchedHalfWords"], 0);
        assert_eq!(report["mismatchedPixels"], 0);
        assert_eq!(report["channelMismatchCounts"], json!([0, 0, 0, 0]));
        assert!(report["mismatchBoundingBox"].is_null());
        assert_eq!(report["maxFiniteAbsoluteError"], 0.0);
        assert_eq!(report["mismatches"], json!([]));
        assert_eq!(report["truncated"], false);
    }

    #[test]
    fn counts_channels_pixels_and_inclusive_bbox_in_row_major_order() {
        let expected = bytes(&[0; 24]);
        let mut words = [0; 24];
        words[4] = 0x3c00;
        words[7] = 0x4000;
        words[14] = 0x4200;
        let report = analyze_rgba16(&expected, &bytes(&words), 3, 2).unwrap();
        assert_eq!(report["totalHalfWords"], 24);
        assert_eq!(report["mismatchedHalfWords"], 3);
        assert_eq!(report["mismatchedPixels"], 2);
        assert_eq!(report["channelMismatchCounts"], json!([1, 0, 1, 1]));
        assert_eq!(report["mismatchBoundingBox"], json!({
            "minX": 0, "minY": 0, "maxX": 1, "maxY": 1,
        }));
        let details = report["mismatches"].as_array().unwrap();
        assert_eq!(details[0]["x"], 1);
        assert_eq!(details[0]["y"], 0);
        assert_eq!(details[0]["channel"], 0);
        assert_eq!(details[1]["channel"], 3);
        assert_eq!(details[2]["x"], 0);
        assert_eq!(details[2]["y"], 1);
        assert_eq!(report["maxFiniteAbsoluteError"], f64::from(super::super::half(0x4200)));
    }

    #[test]
    fn signed_zero_subnormals_and_all_ulp_bucket_boundaries() {
        let expected = bytes(&[0x8000, 0x8001, 0x8001, 0x3c00, 0x3c00, 0x3c00,
            0x3c00, 0x3c00, 0x3c00, 0x3c00, 0xbc01, 0]);
        let actual = bytes(&[0, 0x8002, 1, 0x3c02, 0x3c03, 0x3c07,
            0x3c08, 0x3c1f, 0x3c20, 0x3c01, 0xbc00, 0]);
        let report = analyze_rgba16(&expected, &actual, 3, 1).unwrap();
        assert_eq!(report["mismatchedHalfWords"], 11);
        assert_eq!(report["finiteMismatchUlpBuckets"], json!({
            "1": 4, "2": 1, "3..7": 3, "8..31": 2, "32+": 1,
        }));
        let details = report["mismatches"].as_array().unwrap();
        assert_eq!(details[0]["ulpDistance"], 1);
        assert_eq!(details[0]["expectedValue"].as_f64().unwrap(), 0.0);
        assert_eq!(details[1]["expectedValue"].as_f64().unwrap(),
            f64::from(super::super::half(0x8001)));
        assert_eq!(details[2]["ulpDistance"], 3);
        assert_eq!(details[2]["actualValue"].as_f64().unwrap(),
            f64::from(super::super::half(1)));
        assert_eq!(details[10]["ulpDistance"], 1);
    }

    #[test]
    fn nonfinite_counts_include_matches_and_details_use_nulls() {
        let expected = bytes(&[0x7c00, 0xfc00, 0x7e01, 0x7e01, 0x3c00, 0, 0, 0]);
        let actual = bytes(&[0x7c00, 0x3c00, 0x7e02, 0x7e01, 0xfc00, 0, 0, 0]);
        let report = analyze_rgba16(&expected, &actual, 2, 1).unwrap();
        assert_eq!(report["nonfiniteExpectedHalfWords"], 4);
        assert_eq!(report["nonfiniteActualHalfWords"], 4);
        assert_eq!(report["mismatchedHalfWords"], 3);
        assert_eq!(report["maxFiniteAbsoluteError"], 0.0);
        assert_eq!(report["finiteMismatchUlpBuckets"], json!({
            "1": 0, "2": 0, "3..7": 0, "8..31": 0, "32+": 0,
        }));
        let details = report["mismatches"].as_array().unwrap();
        assert!(details.iter().all(|detail| detail["ulpDistance"].is_null()));
        assert!(details[0]["expectedValue"].is_null());
        assert_eq!(details[0]["actualValue"].as_f64().unwrap(),
            f64::from(super::super::half(0x3c00)));
        assert!(details[1]["expectedValue"].is_null());
        assert!(details[1]["actualValue"].is_null());
        assert_eq!(details[1]["expectedWord"], 0x7e01);
        assert_eq!(details[1]["actualWord"], 0x7e02);
        assert!(details[2]["actualValue"].is_null());
    }

    #[test]
    fn detail_cap_does_not_cap_summary_or_mark_exact_limit_truncated() {
        let expected = bytes(&vec![0; DETAIL_LIMIT]);
        let actual = bytes(&vec![1; DETAIL_LIMIT]);
        let report = analyze_rgba16(&expected, &actual, 1024, 1).unwrap();
        assert_eq!(report["mismatches"].as_array().unwrap().len(), DETAIL_LIMIT);
        assert_eq!(report["truncated"], false);

        let expected = bytes(&vec![0; DETAIL_LIMIT + 4]);
        let mut actual_words = vec![1; DETAIL_LIMIT + 4];
        actual_words[DETAIL_LIMIT..].copy_from_slice(&[0x7c00, 0x4000, 0x8000, 0x7e01]);
        let report = analyze_rgba16(&expected, &bytes(&actual_words), 1025, 1).unwrap();
        assert_eq!(report["totalHalfWords"], DETAIL_LIMIT + 4);
        assert_eq!(report["mismatchedHalfWords"], DETAIL_LIMIT + 4);
        assert_eq!(report["mismatchedPixels"], 1025);
        assert_eq!(report["channelMismatchCounts"], json!([1025, 1025, 1025, 1025]));
        assert_eq!(report["nonfiniteActualHalfWords"], 2);
        assert_eq!(report["maxFiniteAbsoluteError"], f64::from(super::super::half(0x4000)));
        assert_eq!(report["finiteMismatchUlpBuckets"]["1"], DETAIL_LIMIT + 1);
        assert_eq!(report["finiteMismatchUlpBuckets"]["32+"], 1);
        assert_eq!(report["mismatchBoundingBox"]["maxX"], 1024);
        let details = report["mismatches"].as_array().unwrap();
        assert_eq!(details.len(), DETAIL_LIMIT);
        assert_eq!(details[DETAIL_LIMIT - 1]["x"], 1023);
        assert_eq!(details[DETAIL_LIMIT - 1]["channel"], 3);
        assert_eq!(report["truncated"], true);
    }
}
