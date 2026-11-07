//! One submission for A/horizon/A; no CPU readback or hashing between draws.
use super::{
    capture_io::Capture, interval_ms, require, resources::Resource, save, Result, Target, CAPTURE,
    DRAWS, HEIGHT, SOURCE, WIDTH,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, path::Path};
const RUNS: usize = 1 + 3 * DRAWS;
pub(super) struct Plan {
    uniforms: Vec<Vec<u8>>,
    camera: Value,
}
pub(super) struct Context<'a> {
    pub device: &'a wgpu::Device,
    pub queue: &'a wgpu::Queue,
    pub pipeline: &'a wgpu::ComputePipeline,
    pub scene: &'a wgpu::BindGroup,
    pub outputs: &'a wgpu::BindGroup,
    pub targets: &'a [Target],
    pub captured: &'a HashMap<String, Resource>,
    pub output: &'a Path,
    pub source_sha: &'a str,
}
fn scalar(bytes: &[u8], offset: usize) -> f64 {
    f32::from_le_bytes(bytes[offset..offset + 4].try_into().unwrap()) as f64
}
fn vector(bytes: &[u8], offset: usize) -> [f64; 3] {
    [
        scalar(bytes, offset),
        scalar(bytes, offset + 4),
        scalar(bytes, offset + 8),
    ]
}
fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a.iter().zip(b).map(|(a, b)| a * b).sum()
}
fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn validate_uniforms(original: &[u8], views: &[Vec<u8>]) -> Result<()> {
    require(
        original.len() == 496 && views.len() == 3 && views.iter().all(|v| v.len() == 496),
        "Three exact camera packets required",
    )?;
    require(
        views[0] == original && views[2] == original,
        "A controls must preserve captured uniforms",
    )?;
    require(
        views[1] != original,
        "Horizon control must be discriminating",
    )?;
    for offset in (0..496).step_by(4) {
        require(
            scalar(&views[1], offset).is_finite(),
            "Finite camera words required",
        )?;
        if ![288..300, 304..316, 320..332]
            .iter()
            .any(|r| r.contains(&offset))
        {
            require(
                views[1][offset..offset + 4] == original[offset..offset + 4],
                "Only nine camera-axis words may change",
            )?;
        }
    }
    let f = vector(&views[1], 288);
    let r = vector(&views[1], 304);
    let u = vector(&views[1], 320);
    for v in [f, r, u] {
        require((dot(v, v) - 1.0).abs() < 1e-5, "Unit camera axes required")?;
    }
    require(
        dot(f, r).abs() < 1e-5 && dot(f, u).abs() < 1e-5 && dot(r, u).abs() < 1e-5,
        "Orthogonal camera axes required",
    )?;
    require(
        dot(cross(r, u), f) > 0.99999,
        "Captured forward/right/up convention required",
    )?;
    let p = vector(original, 16);
    let c = vector(original, 224);
    let vertical = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    let length = dot(vertical, vertical).sqrt();
    require(
        length.is_finite() && length > 0.5,
        "Planet-relative local up required",
    )?;
    require(
        (dot(f, vertical) / length).abs() < 1e-5,
        "Horizon forward must be tangent to the captured planet",
    )?;
    require(
        dot(u, vertical) / length > 0.99999,
        "Horizon camera must remain upright",
    )?;
    let old_forward = vector(original, 288);
    let projection = dot(old_forward, vertical) / (length * length);
    let heading = [
        old_forward[0] - projection * vertical[0],
        old_forward[1] - projection * vertical[1],
        old_forward[2] - projection * vertical[2],
    ];
    let heading_length = dot(heading, heading).sqrt();
    require(
        heading_length > 1e-8 && dot(f, heading) / heading_length > 0.99999,
        "Horizon heading must preserve the captured forward projection",
    )?;
    Ok(())
}
pub(super) fn validate_plan(capture: &Capture, plan: &Value) -> Result<Plan> {
    require(
        plan["schemaVersion"] == 1
            && plan["kind"] == "retained-primary-camera-batch"
            && plan["captureSha256"] == CAPTURE
            && plan["sourceSha256"] == SOURCE
            && plan["ordinaryFrame"] == false
            && plan["performanceAccepted"] == false,
        "Explicit camera-batch contract required",
    )?;
    let rows = plan["views"].as_array().ok_or("Camera views required")?;
    require(rows.len() == 3, "A/horizon/A schedule required")?;
    let mut uniforms = Vec::new();
    for (i, name) in ["before", "horizon", "after"].into_iter().enumerate() {
        require(rows[i]["name"] == name, "Fixed camera-view order required")?;
        let bytes = rows[i]["uniformBytes"]
            .as_array()
            .ok_or("Camera byte packet required")?
            .iter()
            .map(|v| {
                v.as_u64()
                    .filter(|v| *v <= 255)
                    .map(|v| v as u8)
                    .ok_or("Invalid camera byte")
            })
            .collect::<std::result::Result<Vec<_>, _>>()?;
        require(
            rows[i]["uniformSha256"] == format!("{:x}", Sha256::digest(&bytes)),
            "Camera hash mismatch",
        )?;
        uniforms.push(bytes);
    }
    require(
        format!("{:x}", Sha256::digest(&uniforms[1]))
            == "19da4f72d1a38367327e186d38e5ced4c89bff7d8eb4ef559c75ef2249bfb9dc",
        "Exact qualified horizon packet required",
    )?;
    let input = capture.metadata["inputs"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == "group0:0")
        .ok_or("Captured uniforms required")?;
    validate_uniforms(capture.part_bytes(&input["parts"][0])?, &uniforms)?;
    Ok(Plan {
        uniforms,
        camera: plan["camera"].clone(),
    })
}
fn median(values: &[f64]) -> f64 {
    let mut v = values.to_vec();
    v.sort_by(f64::total_cmp);
    (v[2] + v[3]) * 0.5
}
pub(super) fn run(c: Context<'_>, plan: &Plan) -> Result<Value> {
    let Context {
        device,
        queue,
        pipeline,
        scene,
        outputs,
        targets,
        captured,
        output,
        source_sha,
    } = c;
    let frame_bytes = targets
        .last()
        .map(|t| t.offset + t.row as u64 * HEIGHT as u64)
        .ok_or("Outputs missing")?;
    let pixel_bytes = frame_bytes * RUNS as u64;
    let timestamp_bytes = RUNS as u64 * 16;
    require(
        pixel_bytes + timestamp_bytes <= device.limits().max_buffer_size,
        "Batch readback exceeds adapter limit",
    )?;
    let readback = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("one-batch-readback"),
        size: pixel_bytes + timestamp_bytes,
        usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let query = device.create_query_set(&wgpu::QuerySetDescriptor {
        label: Some("camera-batch-timestamps"),
        ty: wgpu::QueryType::Timestamp,
        count: (RUNS * 2) as u32,
    });
    let resolved = device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: timestamp_bytes,
        usage: wgpu::BufferUsages::QUERY_RESOLVE | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false,
    });
    let poison = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("immutable-batch-poison"),
        size: frame_bytes,
        usage: wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let mut poison_bytes = vec![0u8; frame_bytes as usize];
    for t in targets {
        let word = if t.bpp == 16 {
            0x7fc00123u32.to_le_bytes().to_vec()
        } else {
            0x7e09u16.to_le_bytes().to_vec()
        };
        let end = (t.offset + t.row as u64 * HEIGHT as u64) as usize;
        for chunk in poison_bytes[t.offset as usize..end].chunks_exact_mut(word.len()) {
            chunk.copy_from_slice(&word);
        }
    }
    queue.write_buffer(&poison, 0, &poison_bytes);
    drop(poison_bytes);
    let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("immutable-camera-variants"),
        size: 3 * 496,
        usage: wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    for (i, bytes) in plan.uniforms.iter().enumerate() {
        queue.write_buffer(&uniforms, (i * 496) as u64, bytes);
    }
    let Resource::Buffer(scene_uniform) =
        captured.get("group0:0").ok_or("Uniform resource absent")?
    else {
        return Err("Uniform resource type".into());
    };
    let mut encoder = device.create_command_encoder(&Default::default());
    for run in 0..RUNS {
        let view = if run == 0 { 0 } else { (run - 1) / DRAWS };
        encoder.copy_buffer_to_buffer(&uniforms, (view * 496) as u64, scene_uniform, 0, 496);
        for t in targets {
            encoder.copy_buffer_to_texture(
                wgpu::TexelCopyBufferInfo {
                    buffer: &poison,
                    layout: wgpu::TexelCopyBufferLayout {
                        offset: t.offset,
                        bytes_per_row: Some(t.row),
                        rows_per_image: Some(HEIGHT),
                    },
                },
                wgpu::TexelCopyTextureInfo {
                    texture: &t.texture,
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                },
                t.texture.size(),
            );
        }
        {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("retained-camera-batch-primary"),
                timestamp_writes: Some(wgpu::ComputePassTimestampWrites {
                    query_set: &query,
                    beginning_of_pass_write_index: Some((run * 2) as u32),
                    end_of_pass_write_index: Some((run * 2 + 1) as u32),
                }),
            });
            if run > 0 {
                pass.set_pipeline(pipeline);
                pass.set_bind_group(0, scene, &[]);
                pass.set_bind_group(1, outputs, &[]);
                pass.dispatch_workgroups(99, 70, 1);
            }
        }
        for t in targets {
            encoder.copy_texture_to_buffer(
                wgpu::TexelCopyTextureInfo {
                    texture: &t.texture,
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                },
                wgpu::TexelCopyBufferInfo {
                    buffer: &readback,
                    layout: wgpu::TexelCopyBufferLayout {
                        offset: run as u64 * frame_bytes + t.offset,
                        bytes_per_row: Some(t.row),
                        rows_per_image: Some(HEIGHT),
                    },
                },
                t.texture.size(),
            );
        }
    }
    encoder.resolve_query_set(&query, 0..(RUNS * 2) as u32, &resolved, 0);
    encoder.copy_buffer_to_buffer(&resolved, 0, &readback, pixel_bytes, timestamp_bytes);
    let submitted = std::time::Instant::now();
    queue.submit([encoder.finish()]);
    let (tx, rx) = std::sync::mpsc::channel();
    readback.slice(..).map_async(wgpu::MapMode::Read, move |r| {
        let _ = tx.send(r);
    });
    device.poll(wgpu::Maintain::Wait);
    rx.recv()??;
    let fence_ms = submitted.elapsed().as_secs_f64() * 1000.0;
    let mapped = readback.slice(..).get_mapped_range();
    let mut observations = Vec::new();
    let mut view_hashes: Vec<Option<Vec<String>>> = vec![None, None, None];
    for run in 0..RUNS {
        let omit = run == 0;
        let view = if omit { 0 } else { (run - 1) / DRAWS };
        let name = ["before", "horizon", "after"][view];
        let ts = (pixel_bytes + run as u64 * 16) as usize;
        let begin = u64::from_le_bytes(mapped[ts..ts + 8].try_into()?);
        let end = u64::from_le_bytes(mapped[ts + 8..ts + 16].try_into()?);
        let ms = interval_ms(begin, end, queue.get_timestamp_period())?;
        require(
            ms.is_none_or(|ms| ms <= fence_ms + 1.0),
            "GPU interval outside host submission span",
        )?;
        let mut hashes = Vec::new();
        let mut planes = Vec::new();
        for (plane, t) in targets.iter().enumerate() {
            let mut bytes = Vec::with_capacity((WIDTH * HEIGHT * t.bpp) as usize);
            for y in 0..HEIGHT {
                let start =
                    (run as u64 * frame_bytes + t.offset + y as u64 * t.row as u64) as usize;
                bytes.extend_from_slice(&mapped[start..start + (WIDTH * t.bpp) as usize]);
            }
            let word = (t.bpp / 4) as usize;
            let nonfinite = bytes
                .chunks_exact(word)
                .filter(|w| {
                    if word == 4 {
                        u32::from_le_bytes((*w).try_into().unwrap()) & 0x7f800000 == 0x7f800000
                    } else {
                        u16::from_le_bytes((*w).try_into().unwrap()) & 0x7c00 == 0x7c00
                    }
                })
                .count();
            require(
                nonfinite
                    == if omit {
                        WIDTH as usize * HEIGHT as usize * 4
                    } else {
                        0
                    },
                "Batch poison/finite coverage failed",
            )?;
            let hash = format!("{:x}", Sha256::digest(&bytes));
            hashes.push(hash.clone());
            if run > 0 && run % DRAWS == 0 {
                save(&output.join(format!("{name}-hit{plane}.bin")), &bytes)?;
            }
            planes.push(json!({"plane":plane,"sha256":hash,"nonfiniteWords":nonfinite}));
        }
        if !omit {
            if let Some(first) = &view_hashes[view] {
                require(first == &hashes, "Within-view batch output changed")?;
            } else {
                view_hashes[view] = Some(hashes);
            }
        }
        observations.push(json!({"run":run,"omitted":omit,"view":name,"gpuTicks":(end-begin).to_string(),"gpuMs":ms,"planes":planes}));
    }
    require(
        view_hashes[0] == view_hashes[2],
        "A control did not restore exact output",
    )?;
    require(
        view_hashes[0] != view_hashes[1],
        "Camera view did not discriminate outputs",
    )?;
    let mut medians = Vec::new();
    let mut within_drift = Vec::new();
    for view in 0..3 {
        let values: Vec<_> = observations
            .iter()
            .skip(1 + view * DRAWS + 2)
            .take(DRAWS - 2)
            .map(|r| r["gpuMs"].as_f64())
            .collect();
        if values.iter().all(Option::is_some) {
            let values: Vec<_> = values.into_iter().map(Option::unwrap).collect();
            medians.push(Some(median(&values)));
            let mut early = values[..3].to_vec();
            early.sort_by(f64::total_cmp);
            let mut late = values[3..].to_vec();
            late.sort_by(f64::total_cmp);
            within_drift.push(Some((late[1] / early[1] - 1.0).abs()));
        } else {
            medians.push(None);
            within_drift.push(None);
        }
    }
    let drift = medians[0].zip(medians[2]).map(|(a, b)| (b / a - 1.0).abs());
    let timing_qualified = observations
        .iter()
        .skip(1)
        .all(|r| r["gpuMs"].as_f64().is_some())
        && drift.is_some_and(|d| d <= 0.05)
        && within_drift.iter().all(|d| d.is_some_and(|d| d <= 0.05));
    drop(mapped);
    readback.unmap();
    Ok(
        json!({"schemaVersion":1,"kind":"isolated-primary-camera-batch","captureSha256":CAPTURE,"sourceSha256":source_sha,"baseSourceSha256":SOURCE,
        "singleSubmission":true,"submissions":1,"mapCalls":1,"drawsPerView":DRAWS,"discardFirstDraws":2,
        "camera":plan.camera,"uniformSha256":plan.uniforms.iter().map(|b|format!("{:x}",Sha256::digest(b))).collect::<Vec<_>>(),
        "hostQueueFenceMs":fence_ms,"timestampPeriodNs":queue.get_timestamp_period(),"observations":observations,
        "viewMedianGpuMs":medians,"withinViewDriftRatios":within_drift,"controlDriftRatio":drift,"requiredDriftRatio":0.05,"timingComparisonQualified":timing_qualified,
        "ordinaryFrame":false,"performanceAccepted":false,"fps":Value::Null,"scope":"Orientation-only A/horizon/A; same captured position, no live-frame or full-game FPS acceptance"}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    fn word(bytes: &mut [u8], offset: usize, value: f32) {
        bytes[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
    }
    fn fixture() -> (Vec<u8>, Vec<Vec<u8>>) {
        let mut original = vec![0u8; 496];
        word(&mut original, 20, 370.0);
        word(&mut original, 228, -6371000.0);
        word(&mut original, 292, -std::f32::consts::FRAC_1_SQRT_2);
        word(&mut original, 296, std::f32::consts::FRAC_1_SQRT_2);
        word(&mut original, 304, 1.0);
        word(&mut original, 324, std::f32::consts::FRAC_1_SQRT_2);
        word(&mut original, 328, std::f32::consts::FRAC_1_SQRT_2);
        let mut horizon = original.clone();
        word(&mut horizon, 292, 0.0);
        word(&mut horizon, 296, 1.0);
        word(&mut horizon, 324, 1.0);
        word(&mut horizon, 328, 0.0);
        (original.clone(), vec![original.clone(), horizon, original])
    }
    #[test]
    fn orientation_only_controls_preserve_every_other_word() {
        let (original, views) = fixture();
        assert!(validate_uniforms(&original, &views).is_ok());
        for offset in [0, 16, 20, 32, 224, 236, 300, 316, 332, 492] {
            let mut changed = views.clone();
            word(&mut changed[1], offset, 42.0);
            assert!(
                validate_uniforms(&original, &changed).is_err(),
                "offset {offset}"
            );
        }
    }
    #[test]
    fn bad_axes_nan_noop_and_wrong_controls_reject() {
        let (original, views) = fixture();
        for (offset, value) in [(288, 2.0), (304, -1.0), (292, 0.25), (320, f32::NAN)] {
            let mut changed = views.clone();
            word(&mut changed[1], offset, value);
            assert!(validate_uniforms(&original, &changed).is_err());
        }
        let mut changed = views.clone();
        word(&mut changed[1], 296, -1.0);
        word(&mut changed[1], 304, -1.0);
        assert!(
            validate_uniforms(&original, &changed).is_err(),
            "180 degree heading reversal"
        );
        let mut changed = views.clone();
        changed[1] = original.clone();
        assert!(validate_uniforms(&original, &changed).is_err());
        let mut changed = views.clone();
        changed[2][0] = 1;
        assert!(validate_uniforms(&original, &changed).is_err());
        assert!(validate_uniforms(&original, &views[..2]).is_err());
    }
}
