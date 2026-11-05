//! Tools-only Expand counters. No production renderer imports this module.
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{io::Read, path::Path};

pub fn verify_capture(path: &Path, request: &Value) -> Result<(), String> {
    let mut input = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut block = [0u8; 65536];
    loop {
        let count = input.read(&mut block).map_err(|e| e.to_string())?;
        if count == 0 { break; }
        hash.update(&block[..count]);
    }
    let hash = format!("{:x}", hash.finalize());
    if request["captureSha256"] != hash
        || hash != "1fa2dd96acfa8af2ab63c49033f46f88ab248b2e872045329b30b4a060e4909d" {
        return Err("Pinned counter capture differs".into());
    }
    Ok(())
}

#[derive(Debug)]
pub struct Plan {
    pub code: String,
    pub bytes: u64,
}

pub fn admit_cell_reuse(metadata: &Value, request: &Value) -> Result<Plan, String> {
    let stages = metadata["manifest"]["stages"].as_array().ok_or("Expand stages missing")?;
    let selected: Vec<_> = stages.iter().filter(|s| s["id"] == "specularExpand").collect();
    if selected.len() != 1 || request["schemaVersion"] != 1 || request["stageId"] != "specularExpand" {
        return Err("Cell reuse request identity differs".into());
    }
    let original = selected[0]["code"].as_str().ok_or("Expand source missing")?;
    let hash = format!("{:x}", Sha256::digest(original.as_bytes()));
    if hash != "3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859" || request["originalSha256"] != hash {
        return Err("Cell reuse original pin differs".into());
    }
    let code = request["code"].as_str().filter(|s| s.len() <= 256 * 1024).ok_or("Bounded cell source required")?;
    let hash = format!("{:x}", Sha256::digest(code.as_bytes()));
    if hash != "4a793343e7641b16f1e141acbc2d7984bdff75aeba3cd79f7b9dd4a7422493b6" || request["codeSha256"] != hash {
        return Err("Cell reuse candidate pin differs".into());
    }
    Ok(Plan { code: code.into(), bytes: 0 })
}

pub fn admit(metadata: &Value, request: &Value) -> Result<Plan, String> {
    let width = metadata["frame"]["targetWidth"].as_u64().ok_or("Counter width missing")?;
    let height = metadata["frame"]["targetHeight"].as_u64().ok_or("Counter height missing")?;
    let pixels = width.checked_mul(height).filter(|n| *n > 0 && *n <= 1 << 21)
        .ok_or("Counter extent exceeds budget")?;
    if request["schemaVersion"] != 1 || request["stageId"] != "specularExpand"
        || request["width"] != width || request["height"] != height {
        return Err("Counter request identity/extent mismatch".into());
    }
    let stages = metadata["manifest"]["stages"].as_array().ok_or("Counter stages missing")?;
    let selected: Vec<_> = stages.iter().filter(|s| s["id"] == "specularExpand").collect();
    if selected.len() != 1 || selected[0]["workgroupsZ"] != 1 {
        return Err("Exactly one 2D Expand required".into());
    }
    let original = selected[0]["code"].as_str().ok_or("Counter original source missing")?;
    let hash = format!("{:x}", Sha256::digest(original.as_bytes()));
    if hash != "3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859"
        || request["originalSha256"] != hash {
        return Err("Pinned Expand source differs".into());
    }
    let code = request["code"].as_str().filter(|s| s.len() <= 256 * 1024)
        .ok_or("Bounded counter source required")?;
    let code_hash = format!("{:x}", Sha256::digest(code.as_bytes()));
    if request["codeSha256"] != code_hash
        || code_hash != "64bc06613239e67f43a7186c016dbffad2a24eb82b195f9379ea222fdef2b217" {
        return Err("Counter source hash mismatch".into());
    }
    // Check the unchanged original body independently of the JS source transformer.
    let start = code.find(&original[..70]).ok_or("Original counter body missing")?;
    let end = code.rfind("\n@compute").filter(|end| *end > start).ok_or("Counter wrapper missing")?;
    let mut recovered = code[start..end].replace("fn airQueryOriginalMain(gid: vec3u) {",
        "@compute @workgroup_size(8, 8)\nfn specularMain(@builtin(global_invocation_id) gid: vec3u) {");
    for channel in 0..7 {
        recovered = recovered.replace(&format!("\n  airQueryIncrement({channel}u);"), "");
    }
    if recovered != original { return Err("Counter transform changed original body".into()); }
    Ok(Plan { code: code.into(), bytes: pixels * 32 })
}

pub fn check_records(bytes: &[u8], expected_bytes: u64, wrong_marker_control: bool) -> Result<(), String> {
    if bytes.len() as u64 != expected_bytes || bytes.len() % 32 != 0 || bytes.is_empty() {
        return Err("Counter readback extent mismatch".into());
    }
    let mut missing = 0;
    for record in bytes.chunks_exact(32) {
        if u32::from_le_bytes(record[..4].try_into().unwrap()) != 0x41515259 { missing += 1; }
        if record[4..].chunks_exact(4).any(|v| u32::from_le_bytes(v.try_into().unwrap()) == u32::MAX) {
            return Err("Counter saturation".into());
        }
    }
    let expected = usize::from(wrong_marker_control);
    if missing != expected {
        return Err(format!("AIR_QUERY_COUNTER_COVERAGE: {missing} wrong/missing markers, expected {expected}"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn coverage_control_is_not_a_zero_buffer_pass() {
        let mut bytes = vec![0; 64];
        assert!(check_records(&bytes, 64, false).is_err());
        assert!(check_records(&bytes, 64, true).is_err());
        for offset in [0, 32] { bytes[offset..offset + 4].copy_from_slice(&0x41515259u32.to_le_bytes()); }
        assert!(check_records(&bytes, 64, false).is_ok());
        assert!(check_records(&bytes, 64, true).is_err());
        bytes[..4].fill(0);
        assert!(check_records(&bytes, 64, true).is_ok());
        assert!(check_records(&bytes, 64, false).is_err());
        bytes[4..8].fill(255);
        assert!(check_records(&bytes, 64, true).is_err());
        assert!(check_records(&[], 0, false).is_err());
    }
    #[test]
    fn reject_extent_before_source_or_gpu_work() {
        let m = serde_json::json!({"frame":{"targetWidth":u64::MAX,"targetHeight":2}});
        assert!(admit(&m, &Value::Null).unwrap_err().contains("extent"));
    }
    #[test]
    fn actual_pinned_request_preserves_original_body() {
        let (Ok(capture), Ok(request)) = (std::env::var("AIR_CHARACTER_SPECULAR_CAPTURE"),
            std::env::var("AIR_QUERY_PROBE_REQUEST")) else { return; };
        let captured = super::super::capture_io::load(std::path::Path::new(&capture)).unwrap();
        let mut request: Value = serde_json::from_slice(&std::fs::read(request).unwrap()).unwrap();
        verify_capture(std::path::Path::new(&capture), &request).unwrap();
        let saved = request["captureSha256"].clone();
        request["captureSha256"] = serde_json::json!("wrong");
        assert!(verify_capture(std::path::Path::new(&capture), &request).is_err());
        request["captureSha256"] = saved;
        let plan = admit(&captured.metadata, &request).unwrap();
        assert_eq!(plan.bytes, 788 * 559 * 32);
        request["width"] = serde_json::json!(789);
        assert!(admit(&captured.metadata, &request).is_err());
        if let Ok(path) = std::env::var("AIR_POINT_CELL_REQUEST") {
            let mut cell: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
            verify_capture(std::path::Path::new(&capture), &cell).unwrap();
            assert!(admit_cell_reuse(&captured.metadata, &cell).is_ok());
            cell["codeSha256"] = serde_json::json!("bad");
            assert!(admit_cell_reuse(&captured.metadata, &cell).is_err());
        }
        request["width"] = serde_json::json!(788);
        request["code"] = serde_json::json!(request["code"].as_str().unwrap().replace("airQueryCounts[0]", "airQueryCounts[1]"));
        assert!(admit(&captured.metadata, &request).is_err());
    }
}
