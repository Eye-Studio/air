//! Opt-in actual authored forest capture. No synthetic plane or display-FPS gate.
use super::gpu_tests::{finite_rgba,read_bytes};
use super::*;
use crate::{camera::CameraMode,player::gameplay::GamePlayer,scene::{ActiveScene,GameSceneKind}};
use crate::gfx::{
    local_fog::{LocalFog,pack_forest_frame},native_character::NativeCharacter,
    native_rigid::{ForestHierarchyColorQa,NativeRigid,AtlasSampling},rigid_pass::RigidTargets,
    scene_buffers::SceneBuffers,
    textures::{DecodedSceneTextures,SceneTextureRequirements,DecodedImage},
    uniforms::{OrbitalCoordinates,ViewState},
};
use sha2::{Digest,Sha256};
use std::{path::Path,sync::{Arc,Mutex}};

const WIDTH:u32=640;
const HEIGHT:u32=400;
const WARMUP:usize=4;
const SAMPLES:usize=16;

fn stage(label:&str){
    use std::io::Write;
    println!("FOREST_CAPTURE_STAGE {label}");std::io::stdout().flush().unwrap();
}

fn save(root:&Path,pins:&mut serde_json::Map<String,serde_json::Value>,name:&str,bytes:&[u8]){
    use std::io::Write;
    let mut file=std::fs::OpenOptions::new().write(true).create_new(true).open(root.join(name)).unwrap();
    file.write_all(bytes).unwrap();
    pins.insert(name.into(),serde_json::json!({"bytes":bytes.len(),"sha256":format!("{:x}",Sha256::digest(bytes))}));
}
fn png(root:&Path,pins:&mut serde_json::Map<String,serde_json::Value>,name:&str,pixels:&[[f32;4]]){
    let mut image=image::RgbaImage::new(WIDTH,HEIGHT);
    for (pixel,value) in image.pixels_mut().zip(pixels){
        let mut out=[0u8;4];
        for c in 0..3 {let v=value[c].max(0.);out[c]=((v/(v+1.)).powf(0.4545).clamp(0.,1.)*255.).round() as u8;}
        out[3]=255;*pixel=image::Rgba(out);
    }
    let mut bytes=std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image).write_to(&mut bytes,image::ImageFormat::Png).unwrap();
    save(root,pins,name,&bytes.into_inner());
}
fn mapped(device:&wgpu::Device,buffer:&wgpu::Buffer)->Vec<u8>{
    let (tx,rx)=std::sync::mpsc::channel();
    buffer.slice(..).map_async(wgpu::MapMode::Read,move |r|{let _=tx.send(r);});
    device.poll(wgpu::Maintain::Wait);
    rx.recv_timeout(std::time::Duration::from_secs(30)).unwrap().unwrap();
    let bytes=buffer.slice(..).get_mapped_range().to_vec();buffer.unmap();bytes
}

const TAIL_MS:f64=6.0;

fn timing_distribution(samples:&[f64])->serde_json::Value{
    assert!(!samples.is_empty());
    let mut sorted=samples.to_vec();sorted.sort_by(f64::total_cmp);
    let n=sorted.len();
    let median=if n%2==0 {(sorted[n/2-1]+sorted[n/2])*0.5} else {sorted[n/2]};
    let p95_index=(0.95*n as f64).ceil() as usize-1;
    let body:Vec<f64>=samples.iter().copied().filter(|v|*v<TAIL_MS).collect();
    let tails:Vec<f64>=samples.iter().copied().filter(|v|*v>=TAIL_MS).collect();
    let body_stats=if body.is_empty() {serde_json::Value::Null} else {
        let mut b=body.clone();b.sort_by(f64::total_cmp);
        let bn=b.len();
        let body_median=if bn%2==0 {(b[bn/2-1]+b[bn/2])*0.5} else {b[bn/2]};
        serde_json::json!({"count":bn,"samples_ms":body,"median_ms":body_median,"min_ms":b[0],"max_ms":b[bn-1]})
    };
    let tail_stats=if tails.is_empty() {serde_json::Value::Null} else {
        let mut t=tails.clone();t.sort_by(f64::total_cmp);
        let tn=t.len();
        let tail_median=if tn%2==0 {(t[tn/2-1]+t[tn/2])*0.5} else {t[tn/2]};
        serde_json::json!({"count":tn,"samples_ms":tails,"median_ms":tail_median,"min_ms":t[0],"max_ms":t[tn-1]})
    };
    serde_json::json!({"warmup_frames":WARMUP,"sample_frames":n,"samples_ms":samples,
        "median_ms":median,"p95_ms":sorted[p95_index],"min_ms":sorted[0],"max_ms":sorted[n-1],
        "tail_threshold_ms":TAIL_MS,"body_lt_6ms":body_stats,"tail_ge_6ms":tail_stats,
        "note":"All samples retained; body/tail are partitions of the same series, not discards"})
}

const PHASE_INTERVALS:usize=(QaEncodePhaseStamps::COUNT as usize)-1;

fn phase_intervals(raw:&[u8],period:f64)->Vec<[f64;PHASE_INTERVALS]>{
    let stamps_per=QaEncodePhaseStamps::COUNT as usize;
    assert_eq!(raw.len()% (stamps_per*8),0);
    let mut out=Vec::new();
    for chunk in raw.chunks_exact(stamps_per*8){
        let mut values=[0u64;QaEncodePhaseStamps::COUNT as usize];
        for (i,slot) in values.iter_mut().enumerate(){
            *slot=u64::from_le_bytes(chunk[i*8..i*8+8].try_into().unwrap());
        }
        assert!(values.windows(2).all(|w|w[1]>=w[0]),"QA phase stamps must be nondecreasing");
        out.push(std::array::from_fn(|i|(values[i+1]-values[i]) as f64*period/1e6));
    }
    out
}

fn graph_stage_ids(profile:&ShaderProfile,id:&str)->Vec<String>{
    profile.graph(id).unwrap()["stages"].as_array().unwrap().iter()
        .map(|s|s["id"].as_str().unwrap().to_string()).collect()
}

fn lighting_stage_admission(profile:&ShaderProfile)->serde_json::Value{
    let direct=graph_stage_ids(profile,"direct");
    let specular=graph_stage_ids(profile,"specular");
    // Forest/dry specular: prepare≈classify, expand, lighting+solar+compose≈transport.
    let classify:Vec<_>=specular.iter().filter(|id|id.contains("Prepare")||id.to_lowercase().contains("classify")).cloned().collect();
    let expand:Vec<_>=specular.iter().filter(|id|id.contains("Expand")).cloned().collect();
    let transport:Vec<_>=specular.iter().filter(|id|{
        !id.contains("Prepare")&&!id.contains("Expand")&&!id.to_lowercase().contains("classify")
    }).cloned().collect();
    serde_json::json!({
        "direct_admitted_count":direct.len(),"direct_stage_ids":direct,
        "specular_admitted_count":specular.len(),"specular_stage_ids":specular,
        "specular_ownership":{
            "classify":classify,"expand":expand,"transport":transport,
            "gpu_stamp_scope":"specular interval owns classify+expand+transport as one ProTransport compute pass; intra-pass substage stamps require pro_transport QA hooks (out of this allowlist)"
        },
        "intervening":{
            "glass_intervening":"empty≈0 when glass owner absent (forest)",
            "glossy_indirect_intervening":"empty≈0 when glossy/indirect off"
        }
    })
}

fn phase_timing_report(samples:&[[f64;PHASE_INTERVALS]])->serde_json::Value{
    assert_eq!(samples.len(),SAMPLES);
    let mut phases=serde_json::Map::new();
    for (column,label) in QaEncodePhaseStamps::INTERVAL_LABELS.iter().enumerate(){
        let col:Vec<f64>=samples.iter().map(|row|row[column]).collect();
        phases.insert((*label).into(),timing_distribution(&col));
    }
    let whole:Vec<f64>=samples.iter().map(|row|row.iter().sum()).collect();
    // primary + atmosphere_base (indices 0 + 5)
    let primary_base:Vec<f64>=samples.iter().map(|row|row[0]+row[5]).collect();
    // Matched to legacy combined direct_specular: direct+glass+specular+glossy_indirect (1..4)
    let direct_specular_combined:Vec<f64>=samples.iter().map(|row|row[1]+row[2]+row[3]+row[4]).collect();
    phases.insert("primary_base_rolled".into(),timing_distribution(&primary_base));
    phases.insert("direct_specular_combined".into(),timing_distribution(&direct_specular_combined));
    phases.insert("whole_sum".into(),timing_distribution(&whole));
    serde_json::json!({
        "interval_labels":QaEncodePhaseStamps::INTERVAL_LABELS,
        "primary_base_definition":"primary + atmosphere_base (lighting excluded)",
        "direct_specular_combined_definition":"direct + glass_intervening + specular + glossy_indirect_intervening (matches 1b4617852 combined direct_specular)",
        "phases":phases,
        "per_sample_ms":samples,
    })
}

fn interleaved_visibility_roles()->Vec<&'static str>{
    // ABBAAB until 16 samples each; comparable full/ranges without discarding.
    let pattern=["vis-full","vis-ranges","vis-ranges","vis-full","vis-full","vis-ranges"];
    let mut full=0usize;let mut ranges=0usize;let mut out=Vec::with_capacity(SAMPLES*2);
    while full<SAMPLES||ranges<SAMPLES{
        for &role in &pattern{
            match role{
                "vis-full" if full<SAMPLES=>{out.push(role);full+=1;}
                "vis-ranges" if ranges<SAMPLES=>{out.push(role);ranges+=1;}
                _=>{}
            }
            if full>=SAMPLES&&ranges>=SAMPLES{break;}
        }
    }
    assert_eq!(full,SAMPLES);assert_eq!(ranges,SAMPLES);
    out
}

#[test]
#[ignore="Actual forest/astronaut/Jolt/fog + matched Pro visibility A/B; AIR_GPU_BACKEND and fresh AIR_FOREST_CAPTURE_OUT required"]
fn native_forest_capture_gpu(){
    let output=std::path::PathBuf::from(std::env::var_os("AIR_FOREST_CAPTURE_OUT").expect("Explicit capture directory"));
    assert!(output.is_absolute());std::fs::create_dir(&output).expect("Capture directory must be fresh");
    stage("instance/device");
    let backend=match std::env::var("AIR_GPU_BACKEND").as_deref(){
        Ok("vulkan")=>wgpu::Backends::VULKAN,Ok("dx12")=>wgpu::Backends::DX12,
        _=>panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let setup=crate::gfx::instance::configure_descriptor(wgpu::InstanceDescriptor{backends:backend,..Default::default()}).unwrap();
    assert!(!setup.legacy_fallback,"No silent compiler fallback qualification");
    let instance=wgpu::Instance::new(&setup.descriptor);
    let adapter=pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions{
        power_preference:wgpu::PowerPreference::HighPerformance,compatible_surface:None,force_fallback_adapter:false,
    })).expect("Actual GPU adapter");
    let info=adapter.get_info();assert_ne!(info.device_type,wgpu::DeviceType::Cpu);
    let required_features=super::ProTransportPass::required_features()
        |wgpu::Features::TIMESTAMP_QUERY|wgpu::Features::TIMESTAMP_QUERY_INSIDE_ENCODERS;
    assert!(adapter.features().contains(required_features),"Actual graph timestamps required; no CPU-wall substitute");
    let (device,queue)=pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor{
        required_features,
        required_limits:super::ProTransportPass::aggregate_limits(),..Default::default()
    },None)).unwrap();
    let errors=Arc::new(Mutex::new(Vec::<String>::new()));let listener=errors.clone();
    device.on_uncaptured_error(Box::new(move |e|listener.lock().unwrap().push(e.to_string())));
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    stage("shared scene / Jolt settle");
    let authored=ActiveScene::new(GameSceneKind::Forest);
    let ActiveScene::Planet(planet)=&authored else {panic!("Forest must retain planetary scene owner")};
    let forest=planet.forest.as_ref().expect("Shared forest asset");
    assert_eq!(forest.colliders.len(),3264);assert_eq!(planet.boxes.len(),forest.colliders.len());
    assert!(planet.terrain.is_none()&&planet.ring.is_none()&&planet.lake.is_none());
    assert!(planet.terrain_packet().is_some(),"Shared authored ground must reach Jolt");
    // Shared bark atlas is mipmapped; legacy 8x1 nearest palette is not this route's asset.
    assert_eq!((forest.palette_width,forest.palette_height),(1024,512));
    let mut player=GamePlayer::new(&authored).unwrap().expect("Requires native-jolt; no substitute player");
    assert_eq!(player.jolt_authored_static_count(),3264);
    assert_eq!(player.jolt_max_bodies(),3275,"trunks+player+terrain+planet-ground+headroom");
    for _ in 0..120 {player.advance(1./120.,0.,[0.,0.],false,true,false).unwrap();}
    assert_eq!(player.jolt_authored_static_count(),3264);
    let snapshot=player.snapshot();
    let mut camera=authored.default_camera();camera.mode=CameraMode::Ball;
    camera.follow_player(player.position,snapshot.character.up,&authored);
    let basis=camera.basis_for_scene(&authored);
    let settings=authored.default_settings();
    let mut frame=FrameState::default();frame.apply_scene_settings(&authored,&settings);
    // Explicit sharp capture baseline only; no settings/default mutation.
    frame.enable_aa=0.;frame.dof_mode=0.;frame.time=12.5;
    frame.render_width=WIDTH as f32;frame.render_height=HEIGHT as f32;
    let gpu=authored.to_gpu();assert_eq!(gpu.box_count,0,"Trunks must not duplicate raster geometry in the ray packet");
    frame.sphere_count=gpu.sphere_count as f32;frame.box_count=0.;frame.line_light_count=gpu.line_light_count as f32;
    let profile=ShaderProfile::for_scene(&authored,gpu.line_light_count);assert_eq!(profile,ShaderProfile::Forest);
    assert!(!frame.orbital_geometry && !profile.primary_transmission());
    let mut buffers=SceneBuffers::new_with_water_capability(&device,false);
    let shift=authored.render_origin().sub(camera.pos);buffers.upload(&queue,&gpu.shifted_by(shift.as_f32()));
    let root=crate::gfx::textures::resource_root().unwrap();
    stage("character texture decode/upload");
    let mut decoded=DecodedSceneTextures::load_for_scene(&root,4096,SceneTextureRequirements{
        world:false,lab_materials:false,character:true,
    }).unwrap();
    decoded.ground=DecodedImage{pixels:forest.ground_rgba.to_vec(),width:1,height:1};
    let textures=decoded.upload(&device,&queue,None).unwrap();drop(decoded);
    let compile_start=std::time::Instant::now();
    stage("NativeCharacter compile/load");
    let mut character=pollster::block_on(NativeCharacter::new(&device)).unwrap();
    stage("character pose / shadow upload");
    let uniforms=character.prepare(&queue,frame.time as f64,&camera,&authored,&frame,WIDTH,HEIGHT,true,
        Some(&snapshot.character),Some(&snapshot.spheres)).unwrap();
    buffers.upload_character(&device,&queue,&character.shadow.data).unwrap();
    frame.character_bvh_nodes=character.shadow.node_count() as u32;frame.character_tri_count=0.;
    stage("forest rigid compile/upload");
    let atlas=if forest.palette_height > 1 { AtlasSampling::MipmappedRepeat } else { AtlasSampling::PaletteNearest };
    assert_eq!(atlas,AtlasSampling::MipmappedRepeat,"Shared forest bark uses mipmapped repeat");
    let mut rigid=pollster::block_on(NativeRigid::from_rgba(&device,&queue,&forest.mesh,forest.palette_width,forest.palette_height,
        &forest.palette_rgba,[0.;3],atlas)).unwrap();
    let rigid_frame=rigid.prepare_static(forest,&camera,&authored,&frame,WIDTH,HEIGHT,true).unwrap();
    stage("local fog compile");
    let mut fog=pollster::block_on(LocalFog::new(&device)).unwrap();
    let fog_frame=pack_forest_frame(forest,&camera,&authored,&frame,WIDTH,HEIGHT).unwrap();
    let view=ViewState{
        orbital_coordinates:Some(OrbitalCoordinates::from_body_relative(camera.pos.sub(authored.body_center_world()),authored.gravity_body_radius_f64())),
        ray_y_sign:-1.,coverage_sample_index:0,resolution_width:WIDTH as f32,resolution_height:HEIGHT as f32,
        eye_offset_x:0.,cam_pos:[0.;3],cam_yaw:camera.yaw as f32,cam_pitch:camera.pitch as f32,cam_roll:camera.roll as f32,
        body_center:authored.body_center_at(camera.pos),camera_height:camera.height_above_surface(&authored),
        render_origin:camera.pos.as_f32(),cam_forward:Some(basis.forward.as_f32()),
        cam_right:Some(basis.right.as_f32()),cam_up:Some(basis.up.as_f32()),
    };
    let options=FrameOptions::from_frame(&frame);assert!(!options.dof);
    let progress=ShaderProgress::default();
    stage("Forest orbital-free base graph compile");
    let mut graph=pollster::block_on(ProFrameGraph::new(&device,profile,&progress)).unwrap();
    for (needed,kind) in [(!options.skip_specular,OptionalKind::Reflections),(options.glossy,OptionalKind::Glossy),(options.indirect,OptionalKind::Indirect)]{
        if needed {
            stage(&format!("optional {kind:?} compile"));
            graph.attach(pollster::block_on(OptionalPasses::compile(&device,profile,kind,&progress)).unwrap());
        }
    }
    assert!(graph.reflection.as_ref().is_some_and(|(glass,_)| glass.is_none()),
        "Actual forest reflections must retain Specular without a Glass owner");
    stage("targets / immutable capture");
    let compile_wall_ms=compile_start.elapsed().as_secs_f64()*1000.;
    let scene=pro_resources::image(&device,"forest-capture-scene",WIDTH,HEIGHT,wgpu::TextureFormat::Rgba16Float).unwrap();
    let focus=pro_resources::image(&device,"forest-capture-focus",WIDTH,HEIGHT,wgpu::TextureFormat::Rgba16Float).unwrap();
    let mut targets=graph.create_targets(&device,&scene,&focus).unwrap();
    let captured=graph.trace.capture_view(&device,&frame,&view,&buffers,&textures).unwrap();
    let mut pins=serde_json::Map::new();
    save(&output,&mut pins,"capture-source.rs.txt",include_str!("forest_capture_gpu_tests.rs").as_bytes());
    save(&output,&mut pins,"forest-scene.json",include_str!(concat!(env!("OUT_DIR"),"/forest-scene.json")).as_bytes());
    save(&output,&mut pins,"forest-mesh.bin",include_bytes!(concat!(env!("OUT_DIR"),"/forest-mesh.bin")));
    save(&output,&mut pins,"rigid.wgsl",include_str!("../../shaders/generated/rigid-pro.wgsl").as_bytes());
    save(&output,&mut pins,"fog.wgsl",include_str!("../../shaders/generated/local-fog-compose.wgsl").as_bytes());
    save(&output,&mut pins,"trace.wgsl",profile.trace_source().unwrap().as_bytes());
    for id in ["direct", "specular"] {
        for shader in profile.graph(id).unwrap()["stages"].as_array().unwrap() {
            let file=shader["file"].as_str().unwrap();
            let name=format!("{id}-{}",file.rsplit('/').next().unwrap());
            save(&output,&mut pins,&name,profile.source(file).unwrap().as_bytes());
        }
    }
    for id in ["atmosphere", "output"] {
        let pass=profile.atomic_pass(id).unwrap();
        let file=pass["file"].as_str().unwrap();
        save(&output,&mut pins,&format!("{id}.wgsl"),profile.source(file).unwrap().as_bytes());
    }
    let mut words=vec![0.;crate::constants::UNIFORM_BUFFER_SIZE/4];crate::gfx::uniforms::write_uniforms(&mut words,&frame,&view);
    save(&output,&mut pins,"frame-uniform.bin",bytemuck::cast_slice(&words));
    save(&output,&mut pins,"character-uniform.bin",bytemuck::cast_slice(&uniforms));
    save(&output,&mut pins,"character-shadow.bin",bytemuck::cast_slice(&character.shadow.data));
    save(&output,&mut pins,"rigid-frame.bin",bytemuck::cast_slice(&rigid_frame));
    save(&output,&mut pins,"fog-frame.bin",bytemuck::cast_slice(&fog_frame));
    let mut captures=Vec::new();let mut primary_before=None;let mut material_before=None;
    for (label,enabled) in [("fog-off",false),("fog-on",true),("fog-off-return",false)]{
        stage(&format!("{label} encode 4 warm + 16 lighting-split phase-stamped graphs"));
        let count=SAMPLES as u32*QaEncodePhaseStamps::COUNT;
        let queries=device.create_query_set(&wgpu::QuerySetDescriptor{
            label:Some("forest-phase-graph"),ty:wgpu::QueryType::Timestamp,count,
        });
        let resolve=device.create_buffer(&wgpu::BufferDescriptor{
            label:Some("forest-phase-resolve"),size:u64::from(count)*8,
            usage:wgpu::BufferUsages::QUERY_RESOLVE|wgpu::BufferUsages::COPY_SRC,mapped_at_creation:false,
        });
        let timing_read=device.create_buffer(&wgpu::BufferDescriptor{
            label:Some("forest-phase-readback"),size:u64::from(count)*8,
            usage:wgpu::BufferUsages::COPY_DST|wgpu::BufferUsages::MAP_READ,mapped_at_creation:false,
        });
        // One continuous submission per condition; no image analysis, maps or
        // CPU readback gaps between the four warm and sixteen measured graphs.
        let mut encoder=device.create_command_encoder(&Default::default());
        for index in 0..WARMUP+SAMPLES {
            let qa=if index>=WARMUP {
                Some(QaEncodePhaseStamps{
                    queries:&queries,
                    base:(index-WARMUP) as u32*QaEncodePhaseStamps::COUNT,
                })
            } else {None};
            buffers.encode_surface_rebase(&device,&mut encoder,[shift.x,shift.y,shift.z]).unwrap();
            graph.encode_scene_fog_phases(&device,&mut encoder,&captured,&mut targets,options,
                Some(CharacterComposition{pass:&character.pass,uniforms:&uniforms,materials:&textures}),
                Some(RigidComposition{pass:&rigid.pass,frame:&rigid_frame,color:&rigid.color,sampler:&rigid.sampler,plume:None,draw_ranges:None}),
                if enabled {Some((&mut fog,&fog_frame))} else {None},None,qa.as_ref(),None).unwrap();
        }
        encoder.resolve_query_set(&queries,0..count,&resolve,0);
        encoder.copy_buffer_to_buffer(&resolve,0,&timing_read,0,u64::from(count)*8);
        queue.submit([encoder.finish()]);
        stage(&format!("{label} phase timing map (16x{PHASE_INTERVALS} lighting-split intervals)"));
        let raw_timestamps=mapped(&device,&timing_read);
        assert_eq!(raw_timestamps.len(),SAMPLES*(QaEncodePhaseStamps::COUNT as usize)*8);
        let period=f64::from(queue.get_timestamp_period());assert!(period.is_finite()&&period>0.);
        let phase_samples=phase_intervals(&raw_timestamps,period);
        assert_eq!(phase_samples.len(),SAMPLES);
        let gpu_ms:Vec<f64>=phase_samples.iter().map(|row|row.iter().sum()).collect();
        let timing_file=format!("{label}-phase-timestamps.bin");save(&output,&mut pins,&timing_file,&raw_timestamps);
        let mut timing=timing_distribution(&gpu_ms);
        timing.as_object_mut().unwrap().insert("timestamp_period_ns".into(),period.into());
        timing.as_object_mut().unwrap().insert("raw_timestamps_file".into(),timing_file.clone().into());
        timing.as_object_mut().unwrap().insert("phase_timing".into(),phase_timing_report(&phase_samples));
        timing.as_object_mut().unwrap().insert("timing_method".into(),"qa_lighting_pass_split_stamps_sum".into());
        timing.as_object_mut().unwrap().insert("lighting_stage_admission".into(),lighting_stage_admission(&profile));
        stage(&format!("{label} readback/PNG"));
        // Commit only after both same-frame captures, keeping their motion inputs identical.
        let hdr=read_bytes(&device,&queue,&targets._fx,8);let pixels=finite_rgba(&hdr,label);
        let depth=read_bytes(&device,&queue,&targets.primary.textures()[0],16);
        let material=read_bytes(&device,&queue,&targets.primary.textures()[2],8);
        let flags=finite_rgba(&material,"forest material");
        assert!(depth.chunks_exact(4).all(|v|f32::from_le_bytes(v.try_into().unwrap()).is_finite()));
        let tree_pixels=flags.iter().filter(|v|v[2]==80.).count();
        let character_pixels=flags.iter().filter(|v|(v[2] as u32&2)!=0).count();
        let planet_pixels=flags.iter().filter(|v|(v[2] as u32&1)!=0).count();
        assert!(tree_pixels>0&&character_pixels>0&&planet_pixels>0,"Must actually see trees, astronaut and planet: {tree_pixels}/{character_pixels}/{planet_pixels}");
        let metric_hits=depth.chunks_exact(16).filter(|v|f32::from_le_bytes(v[12..16].try_into().unwrap())>0.).count();assert!(metric_hits>0);
        if let Some(before)=&primary_before {assert_eq!(&depth,before,"Fog must not modify geometry");}else{primary_before=Some(depth.clone());}
        if let Some(before)=&material_before {assert_eq!(&material,before,"Fog must not modify material/motion");}else{material_before=Some(material.clone());}
        save(&output,&mut pins,&format!("{label}-hdr.bin"),&hdr);
        save(&output,&mut pins,&format!("{label}-depth.bin"),&depth);
        save(&output,&mut pins,&format!("{label}-material.bin"),&material);
        save(&output,&mut pins,&format!("{label}-scene.bin"),&read_bytes(&device,&queue,&scene,8));
        save(&output,&mut pins,&format!("{label}-focus.bin"),&read_bytes(&device,&queue,&focus,8));
        png(&output,&mut pins,&format!("{label}.png"),&pixels);
        captures.push((hdr,pixels,serde_json::json!({"label":label,"tree_pixels":tree_pixels,"character_pixels":character_pixels,"planet_pixels":planet_pixels,"metric_hits":metric_hits,"gpu_timing":timing})));
    }
    rigid.commit(rigid_frame);character.commit(uniforms);
    let (off,on)=(&captures[0],&captures[1]);let mut changed=0;let mut max_delta=0f32;
    for i in 0..(WIDTH*HEIGHT) as usize {
        assert_eq!(&off.0[i*8+6..i*8+8],&on.0[i*8+6..i*8+8],"Fog alpha must remain exact");
        let delta=(0..3).map(|c|(off.1[i][c]-on.1[i][c]).abs()).fold(0f32,f32::max);
        max_delta=max_delta.max(delta);if delta>0.001 {changed+=1;}
    }
    assert!(changed>(WIDTH*HEIGHT/100) as usize,"Fog comparison must be nonvacuous");

    // Matched full-Pro visibility A/B (QA-only): identical frozen camera/frame/fog-off,
    // full shadows retained on the mesh; color uses production RigidComposition.draw_ranges.
    use crate::scene::forest_authoring::{
        forest_hierarchy_ranges_qa_enabled_from, forest_visible_ranges_cover, FOREST_VISIBLE_MAX_RANGES,
    };
    assert!(
        !forest_hierarchy_ranges_qa_enabled_from(None),
        "Host default must stay off; fixture drives draw_ranges explicitly"
    );
    stage("matched Pro visibility companion select");
    // Prefer build-baked OUT_DIR companion (same provenance as pinned forest-scene.json);
    // fall back to QA cache bake only if the embedded shared parse rejects.
    let companion=crate::scene::forest_authoring::ForestVisibilityCompanion::shared()
        .unwrap_or_else(|_| ensure_shared_visibility_companion(&qa_companion_path()));
    assert_eq!(companion.index_count,forest.mesh.indices.len() as u32);
    assert_eq!(companion.full_index_range().index_count,rigid.pass.index_count());
    let mut scratch=companion.create_scratch();
    let mut select_cpu_ms=Vec::with_capacity(SAMPLES);
    let mut selected=None;
    for index in 0..WARMUP+SAMPLES {
        let started=std::time::Instant::now();
        let pick=NativeRigid::qa_hierarchy_color_ranges(
            &companion,&rigid_frame,FOREST_VISIBLE_MAX_RANGES,Some(&mut scratch),
        ).unwrap();
        let elapsed_ms=started.elapsed().as_secs_f64()*1000.;
        if index>=WARMUP {select_cpu_ms.push(elapsed_ms);}
        selected=Some(pick);
    }
    let selected=selected.expect("Hierarchy selection");
    let (vp,model)=NativeRigid::static_frame_matrices(&rigid_frame);
    let flat=companion.select_flat(&vp,&model,FOREST_VISIBLE_MAX_RANGES).unwrap();
    assert!(
        forest_visible_ranges_cover(&flat,&selected),
        "Hierarchy must exactly match or conservatively cover flat oracle"
    );
    let flat_equal_hierarchy=flat.ranges==selected.ranges;
    assert!(flat_equal_hierarchy,"Frozen forest capture pose expects exact flat==hierarchy");
    let draw_ranges=NativeRigid::qa_ranges_to_rigid(&selected);
    assert!(!draw_ranges.is_empty(),"Visible ranges must be non-empty for this pose");
    assert!(!selected.fallback,"Fallback full-span would vacate work reduction");
    let full_index_count=companion.index_count;
    let ranges_index_count:u32=draw_ranges.iter().map(|r|r.index_count).sum();
    assert!(
        ranges_index_count>0&&ranges_index_count<full_index_count,
        "Nonvacuous work reduction required: ranges {ranges_index_count} vs full {full_index_count}"
    );
    assert_eq!(
        rigid_color_draw_plan(None),
        RigidColorDrawPlan::FullMesh
    );
    assert!(matches!(
        rigid_color_draw_plan(Some(draw_ranges.as_slice())),
        RigidColorDrawPlan::Selected{range_count} if range_count==draw_ranges.len()
    ));
    let select_cpu=timing_distribution(&select_cpu_ms);
    // Interleaved ABBAAB full/ranges with lighting-split QA stamps; fog off for image parity.
    stage("matched Pro visibility interleaved ABBAAB lighting-split stamps");
    let roles=interleaved_visibility_roles();
    assert_eq!(roles.len(),SAMPLES*2);
    let measured=roles.len();
    let count=(measured as u32)*QaEncodePhaseStamps::COUNT;
    let queries=device.create_query_set(&wgpu::QuerySetDescriptor{
        label:Some("forest-vis-phase-graph"),ty:wgpu::QueryType::Timestamp,count,
    });
    let resolve=device.create_buffer(&wgpu::BufferDescriptor{
        label:Some("forest-vis-phase-resolve"),size:u64::from(count)*8,
        usage:wgpu::BufferUsages::QUERY_RESOLVE|wgpu::BufferUsages::COPY_SRC,mapped_at_creation:false,
    });
    let timing_read=device.create_buffer(&wgpu::BufferDescriptor{
        label:Some("forest-vis-phase-readback"),size:u64::from(count)*8,
        usage:wgpu::BufferUsages::COPY_DST|wgpu::BufferUsages::MAP_READ,mapped_at_creation:false,
    });
    let mut encode_cpu_full=Vec::with_capacity(SAMPLES);
    let mut encode_cpu_ranges=Vec::with_capacity(SAMPLES);
    let mut encoder=device.create_command_encoder(&Default::default());
    for _ in 0..WARMUP {
        for ranges in [None,Some(draw_ranges.as_slice())] {
            buffers.encode_surface_rebase(&device,&mut encoder,[shift.x,shift.y,shift.z]).unwrap();
            graph.encode_scene_fog_phases(&device,&mut encoder,&captured,&mut targets,options,
                Some(CharacterComposition{pass:&character.pass,uniforms:&uniforms,materials:&textures}),
                Some(RigidComposition{
                    pass:&rigid.pass,frame:&rigid_frame,color:&rigid.color,sampler:&rigid.sampler,plume:None,
                    draw_ranges:ranges,
                }),
                None,None,None,None).unwrap();
        }
    }
    for (sample_index,role) in roles.iter().enumerate() {
        let ranges=if *role=="vis-ranges" {Some(draw_ranges.as_slice())} else {None};
        let qa=QaEncodePhaseStamps{
            queries:&queries,
            base:sample_index as u32*QaEncodePhaseStamps::COUNT,
        };
        let cpu_started=std::time::Instant::now();
        buffers.encode_surface_rebase(&device,&mut encoder,[shift.x,shift.y,shift.z]).unwrap();
        graph.encode_scene_fog_phases(&device,&mut encoder,&captured,&mut targets,options,
            Some(CharacterComposition{pass:&character.pass,uniforms:&uniforms,materials:&textures}),
            Some(RigidComposition{
                pass:&rigid.pass,frame:&rigid_frame,color:&rigid.color,sampler:&rigid.sampler,plume:None,
                draw_ranges:ranges,
            }),
            None,None,Some(&qa),None).unwrap();
        let cpu_ms=cpu_started.elapsed().as_secs_f64()*1000.;
        if *role=="vis-ranges" {encode_cpu_ranges.push(cpu_ms);} else {encode_cpu_full.push(cpu_ms);}
    }
    encoder.resolve_query_set(&queries,0..count,&resolve,0);
    encoder.copy_buffer_to_buffer(&resolve,0,&timing_read,0,u64::from(count)*8);
    queue.submit([encoder.finish()]);
    stage("visibility phase timing map (interleaved 16+16 lighting-split)");
    let raw_timestamps=mapped(&device,&timing_read);
    assert_eq!(raw_timestamps.len(),measured*(QaEncodePhaseStamps::COUNT as usize)*8);
    let period=f64::from(queue.get_timestamp_period());assert!(period.is_finite()&&period>0.);
    let all_phases=phase_intervals(&raw_timestamps,period);
    assert_eq!(all_phases.len(),measured);
    let mut full_phases=Vec::with_capacity(SAMPLES);
    let mut ranges_phases=Vec::with_capacity(SAMPLES);
    for (role,phases) in roles.iter().zip(all_phases.iter()) {
        if *role=="vis-ranges" {ranges_phases.push(*phases);} else {full_phases.push(*phases);}
    }
    assert_eq!(full_phases.len(),SAMPLES);assert_eq!(ranges_phases.len(),SAMPLES);
    let timing_file="vis-interleaved-phase-timestamps.bin";
    save(&output,&mut pins,timing_file,&raw_timestamps);
    let mut vis_captures=Vec::new();
    for (label,ranges,phase_samples,encode_cpu_ms) in [
        ("vis-full",None,full_phases.as_slice(),encode_cpu_full.as_slice()),
        ("vis-ranges",Some(draw_ranges.as_slice()),ranges_phases.as_slice(),encode_cpu_ranges.as_slice()),
    ]{
        // Untimed final encode for image/readback after interleaved timing submission.
        let mut img_encoder=device.create_command_encoder(&Default::default());
        buffers.encode_surface_rebase(&device,&mut img_encoder,[shift.x,shift.y,shift.z]).unwrap();
        graph.encode_scene_fog_phases(&device,&mut img_encoder,&captured,&mut targets,options,
            Some(CharacterComposition{pass:&character.pass,uniforms:&uniforms,materials:&textures}),
            Some(RigidComposition{
                pass:&rigid.pass,frame:&rigid_frame,color:&rigid.color,sampler:&rigid.sampler,plume:None,
                draw_ranges:ranges,
            }),
            None,None,None,None).unwrap();
        queue.submit([img_encoder.finish()]);
        let gpu_ms:Vec<f64>=phase_samples.iter().map(|row|row.iter().sum()).collect();
        let mut gpu_timing=timing_distribution(&gpu_ms);
        gpu_timing.as_object_mut().unwrap().insert("timestamp_period_ns".into(),period.into());
        gpu_timing.as_object_mut().unwrap().insert("raw_timestamps_file".into(),timing_file.into());
        gpu_timing.as_object_mut().unwrap().insert("phase_timing".into(),phase_timing_report(phase_samples));
        gpu_timing.as_object_mut().unwrap().insert("timing_method".into(),"qa_lighting_pass_split_stamps_sum_interleaved_ABBAAB".into());
        gpu_timing.as_object_mut().unwrap().insert("lighting_stage_admission".into(),lighting_stage_admission(&profile));
        gpu_timing.as_object_mut().unwrap().insert("interleave".into(),serde_json::json!({
            "pattern":"ABBAAB","roles_order":&roles,"measured_encodes":measured
        }));
        let cpu_encode=timing_distribution(encode_cpu_ms);
        stage(&format!("{label} readback/PNG"));
        let hdr=read_bytes(&device,&queue,&targets._fx,8);let pixels=finite_rgba(&hdr,label);
        let depth=read_bytes(&device,&queue,&targets.primary.textures()[0],16);
        let material=read_bytes(&device,&queue,&targets.primary.textures()[2],8);
        let flags=finite_rgba(&material,"forest material");
        assert!(depth.chunks_exact(4).all(|v|f32::from_le_bytes(v.try_into().unwrap()).is_finite()));
        let tree_pixels=flags.iter().filter(|v|v[2]==80.).count();
        let character_pixels=flags.iter().filter(|v|(v[2] as u32&2)!=0).count();
        let planet_pixels=flags.iter().filter(|v|(v[2] as u32&1)!=0).count();
        assert!(tree_pixels>0&&character_pixels>0&&planet_pixels>0,
            "Visibility A/B must still see trees/astronaut/planet: {tree_pixels}/{character_pixels}/{planet_pixels}");
        let metric_hits=depth.chunks_exact(16).filter(|v|f32::from_le_bytes(v[12..16].try_into().unwrap())>0.).count();
        assert!(metric_hits>0);
        save(&output,&mut pins,&format!("{label}-hdr.bin"),&hdr);
        save(&output,&mut pins,&format!("{label}-depth.bin"),&depth);
        save(&output,&mut pins,&format!("{label}-material.bin"),&material);
        save(&output,&mut pins,&format!("{label}-scene.bin"),&read_bytes(&device,&queue,&scene,8));
        save(&output,&mut pins,&format!("{label}-focus.bin"),&read_bytes(&device,&queue,&focus,8));
        png(&output,&mut pins,&format!("{label}.png"),&pixels);
        vis_captures.push((hdr,depth,material,serde_json::json!({
            "label":label,"tree_pixels":tree_pixels,"character_pixels":character_pixels,"planet_pixels":planet_pixels,
            "metric_hits":metric_hits,"gpu_timing":gpu_timing,"cpu_encode_timing":cpu_encode,
            "draw_plan":format!("{:?}",rigid_color_draw_plan(ranges)),
            "ranges_index_count":ranges.map(|r|r.iter().map(|x|x.index_count).sum::<u32>()).unwrap_or(full_index_count),
            "packed_range_count":ranges.map(|r|r.len()).unwrap_or(1),
        })));
    }
    let (full_vis,ranges_vis)=(&vis_captures[0],&vis_captures[1]);
    // Comparable: exact flat==hierarchy on this frozen pose => exact final color + hit/depth.
    assert_eq!(&full_vis.0,&ranges_vis.0,"Matched Pro final HDR color must be exact");
    assert_eq!(&full_vis.1,&ranges_vis.1,"Matched Pro primary hit/depth must be exact");
    assert_eq!(&full_vis.2,&ranges_vis.2,"Matched Pro material/motion must be exact");
    if let Some(fog_depth)=&primary_before {
        assert_eq!(&full_vis.1,fog_depth,"Visibility full mesh must preserve fog-off geometry hit/depth");
    }

    // Diagnosis-only reflection-off control (not a quality candidate): same frozen
    // motionless inputs, skip_specular, full mesh, fog off; retain all tails.
    stage("reflection-off diagnosis lighting-split stamps");
    let mut reflection_off=options;reflection_off.skip_specular=true;
    assert!(!reflection_off.encode_specular(profile.capabilities().primary_water));
    let off_count=SAMPLES as u32*QaEncodePhaseStamps::COUNT;
    let off_queries=device.create_query_set(&wgpu::QuerySetDescriptor{
        label:Some("forest-reflection-off-phase"),ty:wgpu::QueryType::Timestamp,count:off_count,
    });
    let off_resolve=device.create_buffer(&wgpu::BufferDescriptor{
        label:Some("forest-reflection-off-resolve"),size:u64::from(off_count)*8,
        usage:wgpu::BufferUsages::QUERY_RESOLVE|wgpu::BufferUsages::COPY_SRC,mapped_at_creation:false,
    });
    let off_read=device.create_buffer(&wgpu::BufferDescriptor{
        label:Some("forest-reflection-off-readback"),size:u64::from(off_count)*8,
        usage:wgpu::BufferUsages::COPY_DST|wgpu::BufferUsages::MAP_READ,mapped_at_creation:false,
    });
    let mut off_encoder=device.create_command_encoder(&Default::default());
    for index in 0..WARMUP+SAMPLES {
        let qa=if index>=WARMUP {
            Some(QaEncodePhaseStamps{
                queries:&off_queries,
                base:(index-WARMUP) as u32*QaEncodePhaseStamps::COUNT,
            })
        } else {None};
        buffers.encode_surface_rebase(&device,&mut off_encoder,[shift.x,shift.y,shift.z]).unwrap();
        graph.encode_scene_fog_phases(&device,&mut off_encoder,&captured,&mut targets,reflection_off,
            Some(CharacterComposition{pass:&character.pass,uniforms:&uniforms,materials:&textures}),
            Some(RigidComposition{
                pass:&rigid.pass,frame:&rigid_frame,color:&rigid.color,sampler:&rigid.sampler,plume:None,
                draw_ranges:None,
            }),
            None,None,qa.as_ref(),None).unwrap();
    }
    off_encoder.resolve_query_set(&off_queries,0..off_count,&off_resolve,0);
    off_encoder.copy_buffer_to_buffer(&off_resolve,0,&off_read,0,u64::from(off_count)*8);
    queue.submit([off_encoder.finish()]);
    let off_raw=mapped(&device,&off_read);
    assert_eq!(off_raw.len(),SAMPLES*(QaEncodePhaseStamps::COUNT as usize)*8);
    let off_period=f64::from(queue.get_timestamp_period());assert!(off_period.is_finite()&&off_period>0.);
    let off_phases=phase_intervals(&off_raw,off_period);
    assert_eq!(off_phases.len(),SAMPLES);
    let off_timing_file="reflection-off-phase-timestamps.bin";
    save(&output,&mut pins,off_timing_file,&off_raw);
    let off_gpu_ms:Vec<f64>=off_phases.iter().map(|row|row.iter().sum()).collect();
    let mut off_timing=timing_distribution(&off_gpu_ms);
    off_timing.as_object_mut().unwrap().insert("timestamp_period_ns".into(),off_period.into());
    off_timing.as_object_mut().unwrap().insert("raw_timestamps_file".into(),off_timing_file.into());
    off_timing.as_object_mut().unwrap().insert("phase_timing".into(),phase_timing_report(&off_phases));
    off_timing.as_object_mut().unwrap().insert("timing_method".into(),"qa_lighting_pass_split_stamps_sum_reflection_off_diagnosis".into());
    off_timing.as_object_mut().unwrap().insert("lighting_stage_admission".into(),lighting_stage_admission(&profile));
    // Untimed readback proves geometry still motionless; HDR may differ (diagnosis only).
    let mut off_img=device.create_command_encoder(&Default::default());
    buffers.encode_surface_rebase(&device,&mut off_img,[shift.x,shift.y,shift.z]).unwrap();
    graph.encode_scene_fog_phases(&device,&mut off_img,&captured,&mut targets,reflection_off,
        Some(CharacterComposition{pass:&character.pass,uniforms:&uniforms,materials:&textures}),
        Some(RigidComposition{
            pass:&rigid.pass,frame:&rigid_frame,color:&rigid.color,sampler:&rigid.sampler,plume:None,
            draw_ranges:None,
        }),
        None,None,None,None).unwrap();
    queue.submit([off_img.finish()]);
    let off_hdr=read_bytes(&device,&queue,&targets._fx,8);let off_pixels=finite_rgba(&off_hdr,"reflection-off");
    let off_depth=read_bytes(&device,&queue,&targets.primary.textures()[0],16);
    let off_material=read_bytes(&device,&queue,&targets.primary.textures()[2],8);
    assert_eq!(&off_depth,&full_vis.1,"Reflection-off diagnosis must keep primary hit/depth");
    assert_eq!(&off_material,&full_vis.2,"Reflection-off diagnosis must keep material/motion");
    save(&output,&mut pins,"reflection-off-hdr.bin",&off_hdr);
    save(&output,&mut pins,"reflection-off-depth.bin",&off_depth);
    save(&output,&mut pins,"reflection-off-material.bin",&off_material);
    png(&output,&mut pins,"reflection-off.png",&off_pixels);
    let reflection_off_diag=serde_json::json!({
        "role":"diagnosis-only-reflection-off","quality_candidate":false,
        "skip_specular":true,"fog":"off","draw_ranges":null,
        "exact_primary_hit_depth_vs_vis_full":true,"exact_material_vs_vis_full":true,
        "hdr_may_differ":true,"gpu_timing":off_timing,
        "note":"Compare specular≈0 and direct_specular_combined vs reflection-on ~1.87ms body / ~6ms tails at 1b4617852"
    });

    // Sun-only / no-local-light: omit Direct `directLighting` only. Prepare owns
    // compact color=0 init; solarVisibility/solarLighting/compose unchanged.
    assert_eq!(gpu.line_light_count,0);
    assert!(forest_sun_only_skip_direct_lighting_admitted(&frame));
    assert_eq!(
        graph_stage_ids(&profile,"direct"),
        ["directPrepare","directLighting","directSolarVisibility","directSolarLighting","directCompose"]
    );
    let sun_skip=crate::gfx::pro_transport::TransportEncodeQa{skip_direct_lighting:true};
    let sun_roles=["sun-full","sun-skip","sun-skip","sun-full","sun-full","sun-skip"];
    let mut sun_full_phases=Vec::new();let mut sun_skip_phases=Vec::new();
    let mut sun_full_n=0usize;let mut sun_skip_n=0usize;
    let mut sun_role_order=Vec::new();
    while sun_full_n<SAMPLES||sun_skip_n<SAMPLES{
        for &role in &sun_roles{
            match role{
                "sun-full" if sun_full_n<SAMPLES=>{sun_role_order.push(role);sun_full_n+=1;}
                "sun-skip" if sun_skip_n<SAMPLES=>{sun_role_order.push(role);sun_skip_n+=1;}
                _=>{}
            }
            if sun_full_n>=SAMPLES&&sun_skip_n>=SAMPLES{break;}
        }
    }
    assert_eq!(sun_full_n,SAMPLES);assert_eq!(sun_skip_n,SAMPLES);
    stage("sun-only directLighting skip matched full-Pro ABBAAB");
    let sun_count=(SAMPLES*2) as u32*QaEncodePhaseStamps::COUNT;
    let sun_queries=device.create_query_set(&wgpu::QuerySetDescriptor{
        label:Some("forest-sun-only-phase"),ty:wgpu::QueryType::Timestamp,count:sun_count,
    });
    let sun_resolve=device.create_buffer(&wgpu::BufferDescriptor{
        label:Some("forest-sun-only-resolve"),size:u64::from(sun_count)*8,
        usage:wgpu::BufferUsages::QUERY_RESOLVE|wgpu::BufferUsages::COPY_SRC,mapped_at_creation:false,
    });
    let sun_read=device.create_buffer(&wgpu::BufferDescriptor{
        label:Some("forest-sun-only-readback"),size:u64::from(sun_count)*8,
        usage:wgpu::BufferUsages::COPY_DST|wgpu::BufferUsages::MAP_READ,mapped_at_creation:false,
    });
    let mut sun_encoder=device.create_command_encoder(&Default::default());
    for _ in 0..WARMUP{
        buffers.encode_surface_rebase(&device,&mut sun_encoder,[shift.x,shift.y,shift.z]).unwrap();
        graph.encode_scene_fog_phases(&device,&mut sun_encoder,&captured,&mut targets,options,
            Some(CharacterComposition{pass:&character.pass,uniforms:&uniforms,materials:&textures}),
            Some(RigidComposition{
                pass:&rigid.pass,frame:&rigid_frame,color:&rigid.color,sampler:&rigid.sampler,plume:None,
                draw_ranges:None,
            }),
            None,None,None,None).unwrap();
        buffers.encode_surface_rebase(&device,&mut sun_encoder,[shift.x,shift.y,shift.z]).unwrap();
        graph.encode_scene_fog_phases(&device,&mut sun_encoder,&captured,&mut targets,options,
            Some(CharacterComposition{pass:&character.pass,uniforms:&uniforms,materials:&textures}),
            Some(RigidComposition{
                pass:&rigid.pass,frame:&rigid_frame,color:&rigid.color,sampler:&rigid.sampler,plume:None,
                draw_ranges:None,
            }),
            None,None,None,Some(sun_skip)).unwrap();
    }
    for (measured_i,role) in sun_role_order.iter().enumerate(){
        let qa=QaEncodePhaseStamps{queries:&sun_queries,base:measured_i as u32*QaEncodePhaseStamps::COUNT};
        let skip=if *role=="sun-skip"{Some(sun_skip)}else{None};
        buffers.encode_surface_rebase(&device,&mut sun_encoder,[shift.x,shift.y,shift.z]).unwrap();
        graph.encode_scene_fog_phases(&device,&mut sun_encoder,&captured,&mut targets,options,
            Some(CharacterComposition{pass:&character.pass,uniforms:&uniforms,materials:&textures}),
            Some(RigidComposition{
                pass:&rigid.pass,frame:&rigid_frame,color:&rigid.color,sampler:&rigid.sampler,plume:None,
                draw_ranges:None,
            }),
            None,None,Some(&qa),skip).unwrap();
    }
    sun_encoder.resolve_query_set(&sun_queries,0..sun_count,&sun_resolve,0);
    sun_encoder.copy_buffer_to_buffer(&sun_resolve,0,&sun_read,0,u64::from(sun_count)*8);
    queue.submit([sun_encoder.finish()]);
    let sun_raw=mapped(&device,&sun_read);
    assert_eq!(sun_raw.len(),SAMPLES*2*(QaEncodePhaseStamps::COUNT as usize)*8);
    let sun_period=f64::from(queue.get_timestamp_period());assert!(sun_period.is_finite()&&sun_period>0.);
    let sun_all=phase_intervals(&sun_raw,sun_period);
    assert_eq!(sun_all.len(),SAMPLES*2);
    for (i,role) in sun_role_order.iter().enumerate(){
        if *role=="sun-skip"{sun_skip_phases.push(sun_all[i]);}else{sun_full_phases.push(sun_all[i]);}
    }
    assert_eq!(sun_full_phases.len(),SAMPLES);assert_eq!(sun_skip_phases.len(),SAMPLES);
    let sun_timing_file="sun-only-direct-lighting-skip-phase-timestamps.bin";
    save(&output,&mut pins,sun_timing_file,&sun_raw);
    let mut sun_captures=Vec::new();
    for (label,skip) in [("sun-full",None),("sun-skip",Some(sun_skip))]{
        let mut img=device.create_command_encoder(&Default::default());
        buffers.encode_surface_rebase(&device,&mut img,[shift.x,shift.y,shift.z]).unwrap();
        graph.encode_scene_fog_phases(&device,&mut img,&captured,&mut targets,options,
            Some(CharacterComposition{pass:&character.pass,uniforms:&uniforms,materials:&textures}),
            Some(RigidComposition{
                pass:&rigid.pass,frame:&rigid_frame,color:&rigid.color,sampler:&rigid.sampler,plume:None,
                draw_ranges:None,
            }),
            None,None,None,skip).unwrap();
        queue.submit([img.finish()]);
        let hdr=read_bytes(&device,&queue,&targets._fx,8);let _=finite_rgba(&hdr,label);
        let depth=read_bytes(&device,&queue,&targets.primary.textures()[0],16);
        let material=read_bytes(&device,&queue,&targets.primary.textures()[2],8);
        save(&output,&mut pins,&format!("{label}-hdr.bin"),&hdr);
        save(&output,&mut pins,&format!("{label}-depth.bin"),&depth);
        save(&output,&mut pins,&format!("{label}-material.bin"),&material);
        sun_captures.push((hdr,depth,material));
    }
    assert_eq!(&sun_captures[0].0,&sun_captures[1].0,"Sun-only skip must keep exact final HDR");
    assert_eq!(&sun_captures[0].1,&sun_captures[1].1,"Sun-only skip must keep exact hit/depth");
    assert_eq!(&sun_captures[0].2,&sun_captures[1].2,"Sun-only skip must keep exact material");
    assert_eq!(&sun_captures[0].1,&full_vis.1,"Sun-only full must match vis-full hit/depth");

    // Optional light-present fallback: headlamp admits false → skip refused; full graph retained.
    let lit_frame=FrameState{
        player_light_intensity:1.0,
        line_light_count:frame.line_light_count,
        ambient_method:frame.ambient_method,
        ..FrameState::default()
    };
    assert!(!forest_sun_only_skip_direct_lighting_admitted(&lit_frame));
    let light_fallback=serde_json::json!({
        "player_light_intensity":1.0,
        "admitted":false,
        "skip_not_applied":true,
        "note":"Host gate refuses skip when headlamp/ambient/line lights present; fixture keeps full five-stage Direct"
    });
    let sun_only_ab=serde_json::json!({
        "role":"matched-full-Pro-sun-only-skip-directLighting",
        "candidate":"directLighting",
        "default_off":true,
        "host_env":"AIR_FOREST_SUN_ONLY_SKIP_DIRECT_LIGHTING_QA=1",
        "fixture_passes_qa_direct_explicitly":true,
        "admitted":true,
        "buffer_init":"compact direct-prepare stores DirectCompactPixel(color=0|sky|ring, solarVisibility=1); solar*+compose unchanged",
        "unchanged":["directPrepare","directSolarVisibility","directSolarLighting","directCompose","Sun","atmosphere","shadow"],
        "forest_ownership":{
            "line_light_count":gpu.line_light_count,
            "ray_sphere_count":gpu.sphere_count,
            "ray_box_count":gpu.box_count,
            "ambient_method":frame.ambient_method,
            "player_light_intensity":frame.player_light_intensity,
            "character_emission":"ray-character.js hit.emission=0.0",
            "ground_emission":"ray-scene.js gravity body emission=0.0"
        },
        "exact_final_color_hit_depth":true,
        "interleave":"ABBAAB",
        "roles_order":sun_role_order,
        "gpu_timing_full":{
            "phase_timing":phase_timing_report(&sun_full_phases),
            "timestamp_period_ns":sun_period,
            "raw_timestamps_file":sun_timing_file
        },
        "gpu_timing_skip":{
            "phase_timing":phase_timing_report(&sun_skip_phases),
            "timestamp_period_ns":sun_period,
            "raw_timestamps_file":sun_timing_file
        },
        "light_present_fallback":light_fallback,
        "performance_accepted":false
    });

    device.poll(wgpu::Maintain::Wait);
    let validation=pollster::block_on(device.pop_error_scope());assert!(validation.is_none(),"{validation:?}");
    let errors=errors.lock().unwrap().clone();assert!(errors.is_empty(),"{errors:?}");
    let stage_admission=lighting_stage_admission(&profile);
    let visibility_ab=serde_json::json!({
        "role":"matched-full-Pro-graph-visibility-AB-lighting-pass-split","fog":"off","shadows":"full index buffer retained",
        "flat_equal_hierarchy":flat_equal_hierarchy,"fallback":selected.fallback,
        "selected_unit_count":selected.selected_unit_count,"packed_range_count":selected.packed_range_count,
        "hierarchy_visited_nodes":selected.hierarchy_stats.as_ref().map(|s|s.visited_nodes),
        "full_index_count":full_index_count,"ranges_index_count":ranges_index_count,
        "full_triangle_count":full_index_count/3,"ranges_triangle_count":ranges_index_count/3,
        "index_reduction_fraction":1.-(ranges_index_count as f64)/(full_index_count as f64),
        "work_reduction_asserted":true,"exact_final_color_hit_depth":true,
        "motionless_inputs":true,
        "prior_b3acfe10b":{
            "archive":"%LOCALAPPDATA%/AirQA/full-forest-b3acfe10b-134015",
            "exact_image":true,"full_indices":238896,"ranges_indices":100848,
            "vis_full_median_ms":2.262528,"vis_ranges_median_ms":2.264064,
            "note":"58% fewer indices; whole-graph medians indistinguishable; ~6ms tails dominate p95"
        },
        "prior_1b4617852_combined_direct_specular":{
            "archive":"%LOCALAPPDATA%/AirQA/forest-phase-1b4617852-134800",
            "vis_full_direct_specular_body_median_ms":1.865728,
            "vis_full_direct_specular_median_ms":1.866752,
            "fog_off_return_direct_specular_median_ms":1.868288,
            "direct_specular_tail_ge_6ms_present":true,
            "note":"Combined lighting interval ~1.87ms body / ~6ms spikes; this fixture splits into direct+gaps+specular with direct_specular_combined rollup"
        },
        "lighting_stage_admission":stage_admission,
        "cpu_select_timing":select_cpu,
        "phase_labels":QaEncodePhaseStamps::INTERVAL_LABELS,
        "interleave":"ABBAAB",
        "captures":vis_captures.iter().map(|v|v.3.clone()).collect::<Vec<_>>(),
        "reflection_off_diagnosis":reflection_off_diag,
        "fixture_flags":{
            "AIR_GPU_BACKEND":"required vulkan|dx12 (control d31ffa208 used vulkan)",
            "AIR_FOREST_CAPTURE_OUT":"required fresh absolute output directory",
            "AIR_FOREST_HIERARCHY_RANGES_QA":"host/renderer gate (=1 enables production path); this fixture passes draw_ranges directly and does not require the env",
            "AIR_FOREST_VISIBILITY_COMPANION":"optional companion JSON override; else %LOCALAPPDATA%/AirQA/rust-forest-ranges/forest-visibility-companion.json or OUT_DIR bake",
            "native-jolt":"required feature for GamePlayer settle (control 17.5s)",
            "CARGO_TARGET_DIR":"coordinator short AirQA/f (+ external AirQA/ft); avoid long worktree target paths"
        },
        "control_baseline":"1b4617852 combined direct_specular ~1.87ms body/~6ms tails; d31ffa208 fog; b3acfe10b visibility exact+no median gain"
    });
    let report=serde_json::json!({"width":WIDTH,"height":HEIGHT,"backend":format!("{:?}",info.backend),"adapter":info.name,
        "compiler":setup.compiler_note,"compile_and_prepare_wall_ms":compile_wall_ms,"errors":errors,
        "captures":captures.iter().map(|v|v.2.clone()).collect::<Vec<_>>(),"changed_pixels_threshold_0_001":changed,"max_rgb_delta":max_delta,
        "visibility_ab":visibility_ab,"sun_only_direct_lighting_skip_ab":sun_only_ab,"lighting_stage_admission":stage_admission,
        "settings_debug":format!("{settings:?}"),"overrides":{"aa":false,"dof":false},
        "camera_world":[camera.pos.x,camera.pos.y,camera.pos.z],"render_origin":[planet.render_origin.x,planet.render_origin.y,planet.render_origin.z],
        "body_center":[planet.body_center.x,planet.body_center.y,planet.body_center.z],"profile":profile.id(),
        "primary_transmission":profile.primary_transmission(),"glass_owner":graph.reflection.as_ref().unwrap().0.is_some(),
        "jolt_settle_steps":120,"trunk_colliders":forest.colliders.len(),"jolt_max_bodies":player.jolt_max_bodies(),"ray_box_count":gpu.box_count,
        "front_face":"cw","palette_sampling":"mipmapped/repeat","palette_size":[forest.palette_width,forest.palette_height],
        "total_graph_encodes":3*(WARMUP+SAMPLES)+WARMUP*2+SAMPLES*2+2+(WARMUP+SAMPLES)+1+WARMUP*2+SAMPLES*2+2,
        "image_capture":"Fog cohorts: final measured frame. Visibility: untimed encode after interleaved timing for each role. Reflection-off: diagnosis HDR only; hit/depth/material exact vs vis-full. Sun-only skip: exact HDR/hit/depth vs full Direct; light-present fallback host-gated.",
        "timing_scope":"QA lighting-split stamps: primary, direct, glass_intervening, specular (owns classify/expand/transport stages as one pass), glossy_indirect_intervening, atmosphere_base, rigid_character, fog, output. Rollup direct_specular_combined matches 1b4617852 combined interval. Whole-frame = sum of phases (excludes surface rebase). Interleaved vis A/B + reflection-off diagnosis + sun-only directLighting skip A/B. Body (<6ms) vs tail (>=6ms) partitions keep all samples. Excludes upload/compile/readback/PNG/post/display; not FPS.",
        "timing_statistics":"median of all retained samples; p95 nearest-rank; body_lt_6ms and tail_ge_6ms are partitions of the same series",
        "png_transfer":"pow(max(rawHDR,0)/(max(rawHDR,0)+1),0.4545); no exposure; opaque PNG alpha",
        "execution_passed":true,"ordinary_accepted":false,"quality_accepted":false,"performance_accepted":false,
        "scope":"Actual shared trees, planet, astronaut, local fog, matched full-Pro visibility A/B + Sun-only directLighting skip vs 1b4617852 combined direct_specular; isolated native graph capture, no display/FPS claim.","pins":pins});
    std::fs::write(output.join("report.json"),serde_json::to_vec_pretty(&report).unwrap()).unwrap();
    stage("complete");
    println!("{}",serde_json::json!({
        "output":output,"changed_pixels":changed,"max_rgb_delta":max_delta,"errors":0,
        "visibility_work_reduction":{"full_indices":full_index_count,"ranges_indices":ranges_index_count},
        "visibility_exact_equal":true,"sun_only_skip_exact_equal":true,
        "ordinary_accepted":false,"performance_accepted":false,
        "lighting_pass_split":"source-ready; coordinator GPU gate for AirQA/f short target",
        "stage_admission":stage_admission
    }));
}

fn qa_companion_path() -> std::path::PathBuf {
    if let Some(path) = std::env::var_os("AIR_FOREST_VISIBILITY_COMPANION") {
        return std::path::PathBuf::from(path);
    }
    let local = std::env::var_os("LOCALAPPDATA").expect("LOCALAPPDATA for QA companion cache");
    std::path::PathBuf::from(local)
        .join("AirQA")
        .join("rust-forest-ranges")
        .join("forest-visibility-companion.json")
}

fn ensure_shared_visibility_companion(path: &Path) -> crate::scene::forest_authoring::ForestVisibilityCompanion {
    use crate::scene::forest_authoring::ForestVisibilityCompanion;
    if path.is_file() {
        return ForestVisibilityCompanion::parse(&std::fs::read_to_string(path).unwrap())
            .expect("Cached visibility companion");
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    let root = crate::gfx::textures::project_root();
    let export = root.join("native/tools/export-forest-scene.mjs");
    assert!(export.is_file(), "Shared export-forest-scene.mjs required to bake companion");
    let bake_js = path.with_extension("bake.mjs");
    // Escape Windows paths for a JS string literal via JSON encoding.
    let export_lit = serde_json::to_string(&export.to_string_lossy().replace('\\', "/")).unwrap();
    let out_lit = serde_json::to_string(&path.to_string_lossy()).unwrap();
    let script = format!(
        "import {{ writeFileSync }} from 'node:fs';\n\
         import {{ pathToFileURL }} from 'node:url';\n\
         const {{ exportForestScene }} = await import(pathToFileURL({export_lit}).href);\n\
         const {{ visibilityCompanion }} = exportForestScene({{ visibilityCompanion: true }});\n\
         if (!visibilityCompanion || visibilityCompanion.culling_active !== false)\n\
           throw Error('QA companion bake failed');\n\
         writeFileSync({out_lit}, JSON.stringify(visibilityCompanion));\n"
    );
    std::fs::write(&bake_js, script).unwrap();
    let status = std::process::Command::new("node")
        .arg(&bake_js)
        .current_dir(&root)
        .status()
        .expect("node companion bake");
    let _ = std::fs::remove_file(&bake_js);
    assert!(status.success(), "node exportForestScene visibilityCompanion bake failed");
    ForestVisibilityCompanion::parse(&std::fs::read_to_string(path).unwrap())
        .expect("Fresh visibility companion")
}

fn clear_color(encoder: &mut wgpu::CommandEncoder, texture: &wgpu::Texture, depth_alpha: f64) {
    let view = texture.create_view(&Default::default());
    let _pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
        label: Some("forest-ranges-clear"),
        color_attachments: &[Some(wgpu::RenderPassColorAttachment {
            view: &view,
            resolve_target: None,
            ops: wgpu::Operations {
                load: wgpu::LoadOp::Clear(wgpu::Color {
                    r: 0.,
                    g: 0.,
                    b: 0.,
                    a: depth_alpha,
                }),
                store: wgpu::StoreOp::Store,
            },
        })],
        ..Default::default()
    });
}

/// Offscreen rigid full-vs-hierarchy-ranges color equality. Default encode path unchanged;
/// full index buffer remains the shadow/default submission. Not FPS / MetalFX / host-default.
#[test]
#[ignore = "Actual forest rigid ranges capture; AIR_GPU_BACKEND and optional AIR_FOREST_RANGES_OUT"]
fn native_forest_hierarchy_color_ranges_gpu() {
    use crate::scene::forest_authoring::{
        forest_visible_ranges_cover, FOREST_VISIBLE_MAX_RANGES,
    };

    let output = match std::env::var_os("AIR_FOREST_RANGES_OUT") {
        Some(path) => {
            let output = std::path::PathBuf::from(path);
            assert!(output.is_absolute());
            std::fs::create_dir(&output).expect("Ranges capture directory must be fresh");
            Some(output)
        }
        None => None,
    };
    stage("ranges instance/device");
    let backend = match std::env::var("AIR_GPU_BACKEND").as_deref() {
        Ok("vulkan") => wgpu::Backends::VULKAN,
        Ok("dx12") => wgpu::Backends::DX12,
        _ => panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let setup = crate::gfx::instance::configure_descriptor(wgpu::InstanceDescriptor {
        backends: backend,
        ..Default::default()
    })
    .unwrap();
    assert!(!setup.legacy_fallback, "No silent compiler fallback qualification");
    let instance = wgpu::Instance::new(&setup.descriptor);
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        compatible_surface: None,
        force_fallback_adapter: false,
    }))
    .expect("Actual GPU adapter");
    let info = adapter.get_info();
    assert_ne!(info.device_type, wgpu::DeviceType::Cpu);
    let (device, queue) = pollster::block_on(adapter.request_device(
        &wgpu::DeviceDescriptor {
            required_limits: super::ProTransportPass::aggregate_limits(),
            ..Default::default()
        },
        None,
    ))
    .unwrap();
    let errors = Arc::new(Mutex::new(Vec::<String>::new()));
    let listener = errors.clone();
    device.on_uncaptured_error(Box::new(move |e| listener.lock().unwrap().push(e.to_string())));
    device.push_error_scope(wgpu::ErrorFilter::Validation);

    stage("shared forest + companion select");
    let authored = ActiveScene::new(GameSceneKind::Forest);
    let ActiveScene::Planet(planet) = &authored else {
        panic!("Forest must retain planetary scene owner")
    };
    let forest = planet.forest.as_ref().expect("Shared forest asset");
    let companion = ensure_shared_visibility_companion(&qa_companion_path());
    assert_eq!(companion.index_count, forest.mesh.indices.len() as u32);
    assert!(!companion.units.is_empty());

    let camera = authored.default_camera();
    let settings = authored.default_settings();
    let mut frame = FrameState::default();
    frame.apply_scene_settings(&authored, &settings);
    frame.enable_aa = 0.;
    frame.dof_mode = 0.;
    frame.time = 12.5;
    frame.render_width = WIDTH as f32;
    frame.render_height = HEIGHT as f32;

    let atlas = AtlasSampling::MipmappedRepeat;
    let mut rigid = pollster::block_on(NativeRigid::from_rgba(
        &device,
        &queue,
        &forest.mesh,
        forest.palette_width,
        forest.palette_height,
        &forest.palette_rgba,
        [0.; 3],
        atlas,
    ))
    .unwrap();
    let rigid_frame = rigid
        .prepare_static(forest, &camera, &authored, &frame, WIDTH, HEIGHT, true)
        .unwrap();
    assert_eq!(rigid.pass.index_count(), companion.index_count);

    let mut scratch = companion.create_scratch();
    let selected = NativeRigid::qa_hierarchy_color_ranges(
        &companion,
        &rigid_frame,
        FOREST_VISIBLE_MAX_RANGES,
        Some(&mut scratch),
    )
    .unwrap();
    let (vp, model) = NativeRigid::static_frame_matrices(&rigid_frame);
    let flat = companion
        .select_flat(&vp, &model, FOREST_VISIBLE_MAX_RANGES)
        .unwrap();
    assert!(
        forest_visible_ranges_cover(&flat, &selected),
        "Hierarchy must exactly match or conservatively cover flat oracle"
    );
    assert_eq!(flat.ranges, selected.ranges, "Exact selection preferred on shared forest pose");
    let draw_ranges = NativeRigid::qa_ranges_to_rigid(&selected);
    assert!(
        !draw_ranges.is_empty(),
        "Default forest camera must retain some visible tree/grass ranges"
    );
    // Shadow / default path keeps the full index span; ranges are color-only QA.
    assert_eq!(
        companion.full_index_range().index_count,
        rigid.pass.index_count()
    );

    stage("offscreen rigid full vs ranges");
    let scene_hit = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("forest-ranges-scene-hit"),
        size: wgpu::Extent3d {
            width: WIDTH,
            height: HEIGHT,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba32Float,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::RENDER_ATTACHMENT,
        view_formats: &[],
    });
    let mk = |format| {
        device.create_texture(&wgpu::TextureDescriptor {
            label: Some("forest-ranges-target"),
            size: wgpu::Extent3d {
                width: WIDTH,
                height: HEIGHT,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        })
    };
    let full_color = mk(wgpu::TextureFormat::Rgba16Float);
    let full_hit = mk(wgpu::TextureFormat::Rgba32Float);
    let full_material = mk(wgpu::TextureFormat::Rgba16Float);
    let full_depth = mk(wgpu::TextureFormat::Depth32Float);
    let ranges_color = mk(wgpu::TextureFormat::Rgba16Float);
    let ranges_hit = mk(wgpu::TextureFormat::Rgba32Float);
    let ranges_material = mk(wgpu::TextureFormat::Rgba16Float);
    let ranges_depth = mk(wgpu::TextureFormat::Depth32Float);
    let view = rigid
        .pass
        .capture(&device, &rigid_frame, &rigid.color, &rigid.sampler, &scene_hit)
        .unwrap();

    let mut encoder = device.create_command_encoder(&Default::default());
    clear_color(&mut encoder, &full_color, 0.);
    clear_color(&mut encoder, &full_hit, 0.);
    clear_color(&mut encoder, &full_material, 0.);
    clear_color(&mut encoder, &ranges_color, 0.);
    clear_color(&mut encoder, &ranges_hit, 0.);
    clear_color(&mut encoder, &ranges_material, 0.);
    // Default encode: full mesh (production-identical color submission).
    rigid
        .pass
        .encode(
            &mut encoder,
            &view,
            RigidTargets {
                color: &full_color,
                hit: &full_hit,
                material: &full_material,
                depth: &full_depth,
            },
            [0, 0, WIDTH, HEIGHT],
            true,
        )
        .unwrap();
    // QA ranges: same upload/pass, multiple drawIndexed; empty would have skipped.
    rigid
        .pass
        .encode_draw_ranges(
            &mut encoder,
            &view,
            RigidTargets {
                color: &ranges_color,
                hit: &ranges_hit,
                material: &ranges_material,
                depth: &ranges_depth,
            },
            [0, 0, WIDTH, HEIGHT],
            true,
            Some(&draw_ranges),
        )
        .unwrap();
    // Empty ranges must early-return with no GPU side effects (admission check).
    rigid
        .pass
        .encode_draw_ranges(
            &mut encoder,
            &view,
            RigidTargets {
                color: &ranges_color,
                hit: &ranges_hit,
                material: &ranges_material,
                depth: &ranges_depth,
            },
            [0, 0, WIDTH, HEIGHT],
            false,
            Some(&[]),
        )
        .unwrap();
    queue.submit([encoder.finish()]);

    let full_color_bytes = read_bytes(&device, &queue, &full_color, 8);
    let ranges_color_bytes = read_bytes(&device, &queue, &ranges_color, 8);
    let full_hit_bytes = read_bytes(&device, &queue, &full_hit, 16);
    let ranges_hit_bytes = read_bytes(&device, &queue, &ranges_hit, 16);
    assert_eq!(
        full_color_bytes, ranges_color_bytes,
        "Full vs hierarchy drawRanges color must match exactly for this pose"
    );
    assert_eq!(
        full_hit_bytes, ranges_hit_bytes,
        "Full vs hierarchy drawRanges hit must match exactly for this pose"
    );
    let full_sha = format!("{:x}", Sha256::digest(&full_color_bytes));
    let ranges_sha = format!("{:x}", Sha256::digest(&ranges_color_bytes));
    assert_eq!(full_sha, ranges_sha);

    device.poll(wgpu::Maintain::Wait);
    let validation = pollster::block_on(device.pop_error_scope());
    assert!(validation.is_none(), "{validation:?}");
    let errors = errors.lock().unwrap().clone();
    assert!(errors.is_empty(), "{errors:?}");
    rigid.commit(rigid_frame);

    let report = serde_json::json!({
        "width": WIDTH, "height": HEIGHT,
        "backend": format!("{:?}", info.backend), "adapter": info.name,
        "selected_unit_count": selected.selected_unit_count,
        "packed_range_count": selected.packed_range_count,
        "fallback": selected.fallback,
        "hierarchy_visited_nodes": selected.hierarchy_stats.as_ref().map(|s| s.visited_nodes),
        "flat_equal_hierarchy": flat.ranges == selected.ranges,
        "color_sha256": full_sha,
        "image_equal": true,
        "shadows": "full index buffer retained; ranges are color-only QA",
        "ordinary_accepted": false, "quality_accepted": false, "performance_accepted": false,
        "scope": "Offscreen native rigid full vs hierarchy drawRanges; no FPS/MetalFX/host-default"
    });
    if let Some(output) = &output {
        let mut pins = serde_json::Map::new();
        save(output, &mut pins, "full-color.bin", &full_color_bytes);
        save(output, &mut pins, "ranges-color.bin", &ranges_color_bytes);
        save(output, &mut pins, "full-hit.bin", &full_hit_bytes);
        save(output, &mut pins, "ranges-hit.bin", &ranges_hit_bytes);
        let mut report = report.as_object().unwrap().clone();
        report.insert("pins".into(), serde_json::Value::Object(pins));
        std::fs::write(
            output.join("report.json"),
            serde_json::to_vec_pretty(&serde_json::Value::Object(report)).unwrap(),
        )
        .unwrap();
    }
    stage("ranges complete");
    println!("{report}");
}

/// CPU admission for Pro-frame hierarchy color ranges: exact selected RHI plan,
/// flag-off full mesh, and unchanged full shadow index span. No GPU / FPS.
#[test]
fn native_pro_frame_hierarchy_ranges_admission_observes_selected_rhi_and_flag_off_shadow() {
    use crate::gfx::native_rigid::test_static_forest_frame;
    use crate::gfx::pro_frame::{rigid_color_draw_plan, RigidColorDrawPlan};
    use crate::gfx::uniforms::FrameState;
    use crate::scene::forest_authoring::{
        forest_hierarchy_ranges_qa_enabled_from, ForestAsset, FOREST_VISIBLE_MAX_RANGES,
    };

    assert!(!forest_hierarchy_ranges_qa_enabled_from(None));
    assert_eq!(rigid_color_draw_plan(None), RigidColorDrawPlan::FullMesh);

    let forest = ForestAsset::shared().unwrap();
    let mut qa = ForestHierarchyColorQa::from_shared().unwrap();
    assert_eq!(qa.shadow_index_count(), forest.mesh.indices.len() as u32);
    assert_eq!(qa.shadow_index_count() % 3, 0);

    let scene = ActiveScene::new(GameSceneKind::Forest);
    let camera = scene.default_camera();
    let lighting = FrameState {
        fov: 60.,
        enable_sun: 1.,
        sun_dir: [0., 1., 0.],
        sun_intensity: 36.,
        ..Default::default()
    };
    let rigid_frame =
        test_static_forest_frame(&forest, &camera, &scene, &lighting, WIDTH, HEIGHT).unwrap();
    let (vp, model) = NativeRigid::static_frame_matrices(&rigid_frame);
    assert!(vp.iter().all(|v| v.is_finite()) && model.iter().all(|v| v.is_finite()));

    let selected = qa.select_for_frame(&rigid_frame).unwrap().to_vec();
    let plan_on = rigid_color_draw_plan(Some(selected.as_slice()));
    assert!(
        matches!(plan_on, RigidColorDrawPlan::Selected { range_count } if range_count >= 1)
            || plan_on == RigidColorDrawPlan::SkipEmpty,
        "QA-on Pro color must observe selected or empty-skip RHI plan, got {plan_on:?}"
    );
    assert!(selected.len() <= FOREST_VISIBLE_MAX_RANGES);
    // Second camera matrix reuses the same scratch allocation path.
    let selected_again = qa.select_for_frame(&rigid_frame).unwrap().to_vec();
    assert_eq!(selected, selected_again);
    assert_eq!(rigid_color_draw_plan(None), RigidColorDrawPlan::FullMesh);
    assert_eq!(qa.shadow_index_count(), forest.mesh.indices.len() as u32);
}
