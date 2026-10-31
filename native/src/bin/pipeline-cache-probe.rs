//! Bounded, windowless Vulkan cache gate. Reads only its own locally generated cache.
//! Pipeline creation is not scene dispatch, image quality, FPS, or native integration.
use serde::{Deserialize, Serialize};
use std::{error::Error, fs, io::Write, path::Path, time::Instant};

const MAX_FIXTURE: u64 = 4 * 1024 * 1024;
const MAX_FILE: u64 = 64 * 1024 * 1024;
const MAX_PAYLOAD: usize = 16 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    schema: u32,
    identity: String,
    checksum: String,
    data: Vec<u8>,
}

fn checksum(bytes: &[u8]) -> String {
    let mut hash = 0xcbf29ce484222325u64;
    for byte in bytes {
        hash = (hash ^ u64::from(*byte)).wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn validate_cache(envelope: &Envelope, identity: &str) -> Result<(), &'static str> {
    if envelope.schema != 1 || envelope.identity != identity {
        return Err("Cache identity/schema mismatch");
    }
    if envelope.data.is_empty() || envelope.data.len() > MAX_PAYLOAD {
        return Err("Cache payload extent");
    }
    if envelope.checksum != checksum(&envelope.data) {
        return Err("Cache corruption");
    }
    Ok(())
}

fn read_bounded(path: &Path, limit: u64) -> Result<Vec<u8>, Box<dyn Error>> {
    let file = fs::File::open(path)?;
    if !file.metadata()?.is_file() || file.metadata()?.len() > limit {
        return Err("Input size/type budget".into());
    }
    use std::io::Read;
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err("Input grew beyond budget".into());
    }
    Ok(bytes)
}

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() != 4 || !["off", "write", "load"].contains(&args[1].as_str()) {
        return Err(
            "pipeline-cache-probe <fixture.json> <off|write|load> <own-cache.json> <report.json>"
                .into(),
        );
    }
    let fixture = read_bounded(Path::new(&args[0]), MAX_FIXTURE)?;
    let fixture: serde_json::Value = serde_json::from_slice(&fixture)?;
    let passes = fixture["passes"].as_array().ok_or("Missing passes")?;
    if passes.len() != 1 {
        return Err("Exactly one owned bounded pass required".into());
    }
    let source = passes[0]["code"].as_str().ok_or("Missing WGSL")?;
    let entry = passes[0]["entryPoint"]
        .as_str()
        .ok_or("Missing entry point")?;
    if source.is_empty() || entry.is_empty() || entry.len() > 128 {
        return Err("Empty source/invalid entry point".into());
    }
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: wgpu::Backends::VULKAN,
        ..Default::default()
    });
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .ok_or("No Vulkan adapter")?;
    let info = adapter.get_info();
    if !adapter.features().contains(wgpu::Features::PIPELINE_CACHE) {
        return Err("Application-managed cache unsupported; no backend substitution".into());
    }
    let identity = format!("air-cache-probe-v1/wgpu24/{info:?}/{entry}/{source}");
    let mode = &args[1];
    let envelope: Option<Envelope> = if mode == "load" {
        let envelope: Envelope =
            serde_json::from_slice(&read_bounded(Path::new(&args[2]), MAX_FILE)?)?;
        validate_cache(&envelope, &identity)?;
        Some(envelope)
    } else {
        None
    };
    if mode == "write" && Path::new(&args[2]).exists() {
        return Err("Refusing to overwrite prior cache evidence".into());
    }
    let (device, _) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            label: Some("bounded persistent-cache probe"),
            required_features: wgpu::Features::PIPELINE_CACHE
                | wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES,
            required_limits: adapter.limits(),
            memory_hints: wgpu::MemoryHints::Performance,
        },
        None,
    ))?;
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let cache = if mode == "off" {
        None
    } else {
        // SAFETY: load accepts only our own local get_data output, with exact
        // source/entry/wgpu/adapter/driver identity and corruption checks above.
        // This diagnostic must not be used to import downloaded/untrusted blobs.
        Some(unsafe {
            device.create_pipeline_cache(&wgpu::PipelineCacheDescriptor {
                label: Some("own persistent-cache gate"),
                data: envelope.as_ref().map(|e| e.data.as_slice()),
                fallback: true,
            })
        })
    };
    if let Some(error) = pollster::block_on(device.pop_error_scope()) {
        return Err(format!("Cache validation: {error}").into());
    }
    println!(
        "COMPILING mode={mode} sourceBytes={} adapter={info:?}",
        source.len()
    );
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let start = Instant::now();
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("exact Solar"),
        source: wgpu::ShaderSource::Wgsl(source.into()),
    });
    let module_millis = start.elapsed().as_secs_f64() * 1000.0;
    let pipeline_start = Instant::now();
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("exact Solar"),
        layout: None,
        module: &module,
        entry_point: Some(entry),
        compilation_options: Default::default(),
        cache: cache.as_ref(),
    });
    device.poll(wgpu::Maintain::Wait);
    let pipeline_millis = pipeline_start.elapsed().as_secs_f64() * 1000.0;
    let millis = start.elapsed().as_secs_f64() * 1000.0;
    if let Some(error) = pollster::block_on(device.pop_error_scope()) {
        return Err(format!("Pipeline validation: {error}").into());
    }
    let data = cache.as_ref().and_then(wgpu::PipelineCache::get_data);
    if mode == "write" {
        let data = data.as_ref().ok_or("Driver returned no cache data")?;
        let envelope = Envelope {
            schema: 1,
            identity,
            checksum: checksum(data),
            data: data.clone(),
        };
        validate_cache(&envelope, &envelope.identity)?;
        let bytes = serde_json::to_vec(&envelope)?;
        if bytes.len() as u64 > MAX_FILE {
            return Err("Serialized cache budget".into());
        }
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&args[2])?;
        file.write_all(&bytes)?;
        file.sync_all()?;
    }
    let report = serde_json::json!({"schema":1,"status":"PASS","mode":mode,"adapter":format!("{info:?}"),
        "sourceBytes":source.len(),"sourceChecksum":checksum(source.as_bytes()),"entryPoint":entry,
        "totalCreationMillis":millis,"moduleCreationMillis":module_millis,"pipelineCreationMillis":pipeline_millis,
        "cacheBytesProvided":envelope.as_ref().map_or(0,|e|e.data.len()),
        "cacheBytesAfter":data.as_ref().map_or(0,Vec::len),"errors":[],
        "scope":"Own exact Solar auto-layout pipeline creation only; provided cache bytes do not prove a driver cache hit. No dispatch/FPS/native-host integration."});
    let mut report_file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&args[3])?;
    report_file.write_all(&serde_json::to_vec_pretty(&report)?)?;
    report_file.sync_all()?;
    println!("{report}");
    drop(pipeline);
    drop(cache);
    device.destroy();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn valid() -> Envelope {
        Envelope {
            schema: 1,
            identity: "owned".into(),
            data: vec![1, 2, 3],
            checksum: checksum(&[1, 2, 3]),
        }
    }
    #[test]
    fn exact_identity_and_bytes_only() {
        let mut e = valid();
        assert!(validate_cache(&e, "owned").is_ok());
        assert!(validate_cache(&e, "other").is_err());
        e.schema = 2;
        assert!(validate_cache(&e, "owned").is_err());
    }
    #[test]
    fn corrupt_empty_and_oversized_payloads_reject_before_driver_use() {
        let mut e = valid();
        e.data[0] ^= 1;
        assert!(validate_cache(&e, "owned").is_err());
        e.data.clear();
        assert!(validate_cache(&e, "owned").is_err());
        e.data = vec![0; MAX_PAYLOAD + 1];
        assert!(validate_cache(&e, "owned").is_err());
    }
    #[test]
    fn serialized_envelope_roundtrips_without_changing_driver_bytes() {
        let e = valid();
        let decoded: Envelope = serde_json::from_slice(&serde_json::to_vec(&e).unwrap()).unwrap();
        assert_eq!(decoded.data, e.data);
        assert!(validate_cache(&decoded, "owned").is_ok());
    }
    #[test]
    fn malformed_unknown_or_out_of_range_json_is_rejected() {
        for text in [
            "{",
            r#"{"schema":1,"identity":"owned","checksum":"x","data":[999]}"#,
            r#"{"schema":1,"identity":"owned","checksum":"x","data":[1],"foreign":true}"#,
        ] {
            assert!(serde_json::from_str::<Envelope>(text).is_err());
        }
    }
}
