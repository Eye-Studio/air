//! Opt-in actual authored forest capture. No synthetic plane or display-FPS gate.
use super::gpu_tests::{finite_rgba,read_bytes};
use super::*;
use crate::{camera::CameraMode,player::gameplay::GamePlayer,scene::{ActiveScene,GameSceneKind}};
use crate::gfx::{
    character_shadow_refit::CharacterShadowRefitPass,
    local_fog::{LocalFog,pack_forest_frame},native_character::NativeCharacter,
    native_rigid::{NativeRigid,AtlasSampling},scene_buffers::SceneBuffers,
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

#[test]
#[ignore="Actual forest/astronaut/Jolt/fog capture; AIR_GPU_BACKEND and fresh AIR_FOREST_CAPTURE_OUT required"]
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
        stage(&format!("{label} encode 4 warm + 16 timestamped graphs"));
        let count=(SAMPLES*2) as u32;
        let queries=device.create_query_set(&wgpu::QuerySetDescriptor{
            label:Some("forest-whole-graph"),ty:wgpu::QueryType::Timestamp,count,
        });
        let resolve=device.create_buffer(&wgpu::BufferDescriptor{
            label:Some("forest-timestamp-resolve"),size:u64::from(count)*8,
            usage:wgpu::BufferUsages::QUERY_RESOLVE|wgpu::BufferUsages::COPY_SRC,mapped_at_creation:false,
        });
        let timing_read=device.create_buffer(&wgpu::BufferDescriptor{
            label:Some("forest-timestamp-readback"),size:u64::from(count)*8,
            usage:wgpu::BufferUsages::COPY_DST|wgpu::BufferUsages::MAP_READ,mapped_at_creation:false,
        });
        // One continuous submission per condition; no image analysis, maps or
        // CPU readback gaps between the four warm and sixteen measured graphs.
        let mut encoder=device.create_command_encoder(&Default::default());
        for index in 0..WARMUP+SAMPLES {
            let query=(index.saturating_sub(WARMUP)*2) as u32;
            if index>=WARMUP {encoder.write_timestamp(&queries,query);}
            buffers.encode_surface_rebase(&device,&mut encoder,[shift.x,shift.y,shift.z]).unwrap();
            graph.encode_scene_fog_profiled(&device,&mut encoder,&captured,&mut targets,options,
                Some(CharacterComposition{pass:&character.pass,uniforms:&uniforms,materials:&textures}),
                Some(RigidComposition{pass:&rigid.pass,frame:&rigid_frame,color:&rigid.color,sampler:&rigid.sampler,plume:None}),
                if enabled {Some((&mut fog,&fog_frame))} else {None},None).unwrap();
            if index>=WARMUP {encoder.write_timestamp(&queries,query+1);}
        }
        encoder.resolve_query_set(&queries,0..count,&resolve,0);
        encoder.copy_buffer_to_buffer(&resolve,0,&timing_read,0,u64::from(count)*8);
        queue.submit([encoder.finish()]);
        stage(&format!("{label} timing map (16 intervals)"));
        let raw_timestamps=mapped(&device,&timing_read);
        assert_eq!(raw_timestamps.len(),SAMPLES*16);
        let period=f64::from(queue.get_timestamp_period());assert!(period.is_finite()&&period>0.);
        let mut gpu_ms=Vec::with_capacity(SAMPLES);let mut last_end=None;
        for pair in raw_timestamps.chunks_exact(16){
            let start=u64::from_le_bytes(pair[..8].try_into().unwrap());
            let end=u64::from_le_bytes(pair[8..].try_into().unwrap());
            assert!(end>start);if let Some(previous)=last_end {assert!(start>=previous);}
            last_end=Some(end);gpu_ms.push((end-start) as f64*period/1e6);
        }
        let mut sorted=gpu_ms.clone();sorted.sort_by(f64::total_cmp);
        let median=(sorted[SAMPLES/2-1]+sorted[SAMPLES/2])*0.5;
        let p95_index=(0.95*SAMPLES as f64).ceil() as usize-1;
        let timing_file=format!("{label}-timestamps.bin");save(&output,&mut pins,&timing_file,&raw_timestamps);
        let timing=serde_json::json!({"warmup_frames":WARMUP,"sample_frames":SAMPLES,
            "timestamp_period_ns":period,"raw_timestamps_file":timing_file,"gpu_ms":gpu_ms,
            "median_ms":median,"p95_ms":sorted[p95_index],"min_ms":sorted[0],"max_ms":sorted[SAMPLES-1]});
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
    device.poll(wgpu::Maintain::Wait);
    let validation=pollster::block_on(device.pop_error_scope());assert!(validation.is_none(),"{validation:?}");
    let errors=errors.lock().unwrap().clone();assert!(errors.is_empty(),"{errors:?}");
    let report=serde_json::json!({"width":WIDTH,"height":HEIGHT,"backend":format!("{:?}",info.backend),"adapter":info.name,
        "compiler":setup.compiler_note,"compile_and_prepare_wall_ms":compile_wall_ms,"errors":errors,
        "captures":captures.iter().map(|v|v.2.clone()).collect::<Vec<_>>(),"changed_pixels_threshold_0_001":changed,"max_rgb_delta":max_delta,
        "settings_debug":format!("{settings:?}"),"overrides":{"aa":false,"dof":false},
        "camera_world":[camera.pos.x,camera.pos.y,camera.pos.z],"render_origin":[planet.render_origin.x,planet.render_origin.y,planet.render_origin.z],
        "body_center":[planet.body_center.x,planet.body_center.y,planet.body_center.z],"profile":profile.id(),
        "primary_transmission":profile.primary_transmission(),"glass_owner":graph.reflection.as_ref().unwrap().0.is_some(),
        "jolt_settle_steps":120,"trunk_colliders":forest.colliders.len(),"jolt_max_bodies":player.jolt_max_bodies(),"ray_box_count":gpu.box_count,
        "front_face":"cw","palette_sampling":"mipmapped/repeat","palette_size":[forest.palette_width,forest.palette_height],
        "total_graph_encodes":3*(WARMUP+SAMPLES),
        "image_capture":"Final measured frame of each fixed-frame cohort; intermediate HDR images are not retained",
        "timing_scope":"GPU encoder timestamps: surface rebase + complete Pro graph including rigid/character, optional local fog and output. Excludes upload/compile/CPU encoding/readback/PNG/post/display; not FPS.",
        "timing_statistics":"median averages sorted positions 7/8; p95 nearest-rank ceil(.95*16)-1; four untimed warm graphs then sixteen timed graphs in one submission per condition",
        "png_transfer":"pow(max(rawHDR,0)/(max(rawHDR,0)+1),0.4545); no exposure; opaque PNG alpha",
        "execution_passed":true,"ordinary_accepted":false,"quality_accepted":false,"performance_accepted":false,
        "scope":"Actual shared trees, planet, astronaut and local fog; isolated native graph capture, no display/FPS claim; tree secondary visibility and shadowed fog lighting remain open.","pins":pins});
    std::fs::write(output.join("report.json"),serde_json::to_vec_pretty(&report).unwrap()).unwrap();
    stage("complete");
    println!("{}",serde_json::json!({"output":output,"changed_pixels":changed,"max_rgb_delta":max_delta,"errors":0,"ordinary_accepted":false}));
}

/// Linear HDR decode for f16 RGBA8 payloads (same half rules as pro_frame_gpu_tests).
fn hdr_half(word:u16)->f32{
    let sign=if word&0x8000==0{1.}else{-1.};
    let exponent=(word>>10)&31;let fraction=word&1023;
    match exponent{
        0=>sign*f32::from(fraction)*2f32.powi(-24),
        31=>if fraction==0{sign*f32::INFINITY}else{f32::NAN},
        _=>sign*(1.+f32::from(fraction)/1024.)*2f32.powi(i32::from(exponent)-15),
    }
}
fn hdr_max_abs_delta(a:&[u8],b:&[u8])->f32{
    assert_eq!(a.len(),b.len());
    let mut max=0f32;
    for (left,right) in a.chunks_exact(2).zip(b.chunks_exact(2)){
        let d=(hdr_half(u16::from_le_bytes(left.try_into().unwrap()))
            -hdr_half(u16::from_le_bytes(right.try_into().unwrap()))).abs();
        if d>max{max=d;}
    }
    max
}
fn hdr_changed_pixels(a:&[u8],b:&[u8],tol:f32)->usize{
    assert_eq!(a.len(),b.len());
    a.chunks_exact(8).zip(b.chunks_exact(8)).filter(|(left,right)|{
        (0..4).any(|c|{
            let lo=hdr_half(u16::from_le_bytes(left[c*2..c*2+2].try_into().unwrap()));
            let ro=hdr_half(u16::from_le_bytes(right[c*2..c*2+2].try_into().unwrap()));
            (lo-ro).abs()>tol
        })
    }).count()
}
fn material_character_pixels(material:&[u8])->usize{
    finite_rgba(material,"forest material").iter().filter(|v|(v[2] as u32&2)!=0).count()
}

/// Capture one Forest Pro graph frame after the caller has published the character shadow packet.
fn forest_encode_readback(
    device:&wgpu::Device,queue:&wgpu::Queue,buffers:&SceneBuffers,graph:&ProFrameGraph,
    captured:&crate::gfx::pro_trace::ProTraceView,targets:&mut ProFrameTargets,
    options:FrameOptions,shift:[f64;3],character:&NativeCharacter,uniforms:&[f32;128],
    textures:&crate::gfx::textures::SceneTextures,rigid:&NativeRigid,rigid_frame:&[f32;104],
)->(Vec<u8>,Vec<u8>,Vec<u8>){
    let mut encoder=device.create_command_encoder(&Default::default());
    buffers.encode_surface_rebase(device,&mut encoder,shift).unwrap();
    graph.encode_scene_fog_profiled(device,&mut encoder,captured,targets,options,
        Some(CharacterComposition{pass:&character.pass,uniforms,materials:textures}),
        Some(RigidComposition{pass:&rigid.pass,frame:rigid_frame,color:&rigid.color,sampler:&rigid.sampler,plume:None}),
        None,None).unwrap();
    queue.submit([encoder.finish()]);
    let hdr=read_bytes(device,queue,&targets._fx,8);
    let depth=read_bytes(device,queue,&targets.primary.textures()[0],16);
    let material=read_bytes(device,queue,&targets.primary.textures()[2],8);
    (hdr,depth,material)
}

/// Ignored offscreen Vulkan: same frozen Forest astronaut/camera, CPU upload vs production
/// `CharacterShadowRefitPass::encode_into` into `SceneBuffers.character_buffer` in the same
/// encoder before the Pro graph. Captures HDR/depth/material; negative arm clears the packet.
#[test]
#[ignore="Offscreen Vulkan Forest CPU-upload vs CharacterShadowRefitPass::encode_into rendered frame; AIR_GPU_BACKEND=vulkan; coordinator owns GPU"]
fn native_forest_cpu_vs_gpu_refit_rendered_frame(){
    // Tolerances: primary depth/material must be bit-exact (raster owns silhouette).
    // HDR allows tiny linear f16 deltas from BVH FP contraction (packet gate uses 1e-5).
    const HDR_TOL:f32=1e-3;
    const NEG_MIN_CHANGED:usize=64;

    let backend=match std::env::var("AIR_GPU_BACKEND").as_deref(){
        Ok("vulkan")=>wgpu::Backends::VULKAN,
        _=>panic!("Set AIR_GPU_BACKEND=vulkan for this offscreen regression"),
    };
    stage("refit-frame instance/device");
    let setup=crate::gfx::instance::configure_descriptor(wgpu::InstanceDescriptor{backends:backend,..Default::default()}).unwrap();
    assert!(!setup.legacy_fallback,"No silent compiler fallback qualification");
    let instance=wgpu::Instance::new(&setup.descriptor);
    let adapter=pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions{
        power_preference:wgpu::PowerPreference::HighPerformance,compatible_surface:None,force_fallback_adapter:false,
    })).expect("Actual GPU adapter");
    let info=adapter.get_info();assert_ne!(info.device_type,wgpu::DeviceType::Cpu);
    assert_eq!(info.backend,wgpu::Backend::Vulkan,"Fixture is Vulkan-only");
    let required_features=super::ProTransportPass::required_features();
    assert!(adapter.features().contains(required_features),"Pro transport features required");
    let (device,queue)=pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor{
        required_features,required_limits:super::ProTransportPass::aggregate_limits(),..Default::default()
    },None)).unwrap();
    let errors=Arc::new(Mutex::new(Vec::<String>::new()));let listener=errors.clone();
    device.on_uncaptured_error(Box::new(move |e|listener.lock().unwrap().push(e.to_string())));
    device.push_error_scope(wgpu::ErrorFilter::Validation);

    stage("refit-frame shared Forest / Jolt settle / freeze pose+camera");
    let authored=ActiveScene::new(GameSceneKind::Forest);
    let ActiveScene::Planet(planet)=&authored else {panic!("Forest must retain planetary scene owner")};
    let forest=planet.forest.as_ref().expect("Shared forest asset");
    assert_eq!(forest.colliders.len(),3264);
    let mut player=GamePlayer::new(&authored).unwrap().expect("Requires native-jolt");
    for _ in 0..120 {player.advance(1./120.,0.,[0.,0.],false,true,false).unwrap();}
    let snapshot=player.snapshot();
    let mut camera=authored.default_camera();camera.mode=CameraMode::Ball;
    camera.follow_player(player.position,snapshot.character.up,&authored);
    let basis=camera.basis_for_scene(&authored);
    let settings=authored.default_settings();
    let mut frame=FrameState::default();frame.apply_scene_settings(&authored,&settings);
    frame.enable_aa=0.;frame.dof_mode=0.;frame.time=12.5;
    frame.render_width=WIDTH as f32;frame.render_height=HEIGHT as f32;
    let gpu=authored.to_gpu();assert_eq!(gpu.box_count,0);
    frame.sphere_count=gpu.sphere_count as f32;frame.box_count=0.;frame.line_light_count=gpu.line_light_count as f32;
    let profile=ShaderProfile::for_scene(&authored,gpu.line_light_count);assert_eq!(profile,ShaderProfile::Forest);
    let mut buffers=SceneBuffers::new_with_water_capability(&device,false);
    let shift=authored.render_origin().sub(camera.pos);buffers.upload(&queue,&gpu.shifted_by(shift.as_f32()));
    let root=crate::gfx::textures::resource_root().unwrap();
    let mut decoded=DecodedSceneTextures::load_for_scene(&root,4096,SceneTextureRequirements{
        world:false,lab_materials:false,character:true,
    }).unwrap();
    decoded.ground=DecodedImage{pixels:forest.ground_rgba.to_vec(),width:1,height:1};
    let textures=decoded.upload(&device,&queue,None).unwrap();drop(decoded);

    stage("refit-frame character/rigid/graph");
    let mut character=pollster::block_on(NativeCharacter::new(&device)).unwrap();
    // One frozen prepare: CPU refit publishes the reference packet; GPU arm recomputes via encode_into.
    let uniforms=character.prepare(&queue,frame.time as f64,&camera,&authored,&frame,WIDTH,HEIGHT,true,
        Some(&snapshot.character),Some(&snapshot.spheres)).unwrap();
    let cpu_packet=character.shadow.data.clone();
    assert!(!cpu_packet.is_empty(),"CPU shadow packet must be non-empty");
    assert!(cpu_packet.iter().all(|v|v.is_finite()));
    character.ensure_shadow_gpu_refit_plan().unwrap();
    let plan=character.shadow_gpu_refit_plan().expect("GPU refit plan").clone();
    let model=NativeCharacter::shadow_model_matrix(&uniforms);
    buffers.ensure_character_floats(&device,cpu_packet.len() as u64).unwrap();
    frame.character_bvh_nodes=plan.node_count;frame.character_tri_count=0.;

    let atlas=if forest.palette_height>1{AtlasSampling::MipmappedRepeat}else{AtlasSampling::PaletteNearest};
    let mut rigid=pollster::block_on(NativeRigid::from_rgba(&device,&queue,&forest.mesh,forest.palette_width,forest.palette_height,
        &forest.palette_rgba,[0.;3],atlas)).unwrap();
    let rigid_frame=rigid.prepare_static(forest,&camera,&authored,&frame,WIDTH,HEIGHT,true).unwrap();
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
    let mut graph=pollster::block_on(ProFrameGraph::new(&device,profile,&progress)).unwrap();
    for (needed,kind) in [(!options.skip_specular,OptionalKind::Reflections),(options.glossy,OptionalKind::Glossy),(options.indirect,OptionalKind::Indirect)]{
        if needed {
            graph.attach(pollster::block_on(OptionalPasses::compile(&device,profile,kind,&progress)).unwrap());
        }
    }
    let scene=pro_resources::image(&device,"forest-refit-frame-scene",WIDTH,HEIGHT,wgpu::TextureFormat::Rgba16Float).unwrap();
    let focus=pro_resources::image(&device,"forest-refit-frame-focus",WIDTH,HEIGHT,wgpu::TextureFormat::Rgba16Float).unwrap();
    let mut targets=graph.create_targets(&device,&scene,&focus).unwrap();
    // Capture after character capacity is final so bind groups see the live character_buffer.
    let captured=graph.trace.capture_view(&device,&frame,&view,&buffers,&textures).unwrap();
    let surface_shift=[shift.x,shift.y,shift.z];

    stage("refit-frame CPU upload arm");
    buffers.upload_character(&device,&queue,&cpu_packet).unwrap();
    let (cpu_hdr,cpu_depth,cpu_material)=forest_encode_readback(
        &device,&queue,&buffers,&graph,&captured,&mut targets,options,surface_shift,
        &character,&uniforms,&textures,&rigid,&rigid_frame);
    let _=finite_rgba(&cpu_hdr,"cpu hdr");
    assert!(cpu_depth.chunks_exact(4).all(|v|f32::from_le_bytes(v.try_into().unwrap()).is_finite()));
    let cpu_character_pixels=material_character_pixels(&cpu_material);
    assert!(cpu_character_pixels>0,"Fixture must show the astronaut (material flag bit1): {cpu_character_pixels}");

    stage("refit-frame GPU encode_into arm");
    let mut refit=pollster::block_on(CharacterShadowRefitPass::new(&device)).unwrap();
    refit.invalidate_output();
    let (base,capacity,generation)={
        let slot=buffers.character_shadow_refit_output();
        (slot.output_base_floats,slot.output_float_capacity,slot.generation)
    };
    refit.admit(&device,&plan,character.shadow_positions(),character.shadow_uvs(),&model,
        base,capacity).unwrap();
    let mut encoder=device.create_command_encoder(&Default::default());
    // Production ordering: rebase, then encode_into into character_buffer, then Pro graph.
    buffers.encode_surface_rebase(&device,&mut encoder,surface_shift).unwrap();
    let stats=refit.encode_into(&device,&queue,&mut encoder,&plan,character.shadow_positions(),
        character.shadow_uvs(),&model,&buffers.character_buffer,base,capacity,generation).unwrap();
    assert!(stats.output_floats>0);
    graph.encode_scene_fog_profiled(&device,&mut encoder,&captured,&mut targets,options,
        Some(CharacterComposition{pass:&character.pass,uniforms:&uniforms,materials:&textures}),
        Some(RigidComposition{pass:&rigid.pass,frame:&rigid_frame,color:&rigid.color,sampler:&rigid.sampler,plume:None}),
        None,None).unwrap();
    queue.submit([encoder.finish()]);
    let gpu_hdr=read_bytes(&device,&queue,&targets._fx,8);
    let gpu_depth=read_bytes(&device,&queue,&targets.primary.textures()[0],16);
    let gpu_material=read_bytes(&device,&queue,&targets.primary.textures()[2],8);
    let _=finite_rgba(&gpu_hdr,"gpu hdr");
    let gpu_character_pixels=material_character_pixels(&gpu_material);
    assert!(gpu_character_pixels>0,"GPU-refit arm must retain visible astronaut: {gpu_character_pixels}");
    assert_eq!(cpu_depth,gpu_depth,"Primary depth must match (raster geometry, not shadow packet)");
    assert_eq!(cpu_material,gpu_material,"Material/motion must match across shadow publish routes");
    let hdr_delta=hdr_max_abs_delta(&cpu_hdr,&gpu_hdr);
    let hdr_changed=hdr_changed_pixels(&cpu_hdr,&gpu_hdr,HDR_TOL);
    assert!(hdr_delta<=HDR_TOL,"CPU vs GPU-refit HDR max |Δ|={hdr_delta} exceeds {HDR_TOL}");
    assert_eq!(hdr_changed,0,"CPU vs GPU-refit HDR pixels above {HDR_TOL}: {hdr_changed}");

    stage("refit-frame negative missing-packet arm");
    // Disable traversal, not the data: zeroed nodes with an active count form cycles.
    frame.character_bvh_nodes=0;
    let no_shadow=graph.trace.capture_view(&device,&frame,&view,&buffers,&textures).unwrap();
    let (neg_hdr,neg_depth,neg_material)=forest_encode_readback(
        &device,&queue,&buffers,&graph,&no_shadow,&mut targets,options,surface_shift,
        &character,&uniforms,&textures,&rigid,&rigid_frame);
    let _=finite_rgba(&neg_hdr,"neg hdr");
    let neg_character_pixels=material_character_pixels(&neg_material);
    assert!(neg_character_pixels>0,"Negative arm must still rasterize the astronaut");
    assert_eq!(neg_depth,cpu_depth,"Clearing shadow packet must not change primary depth");
    assert_eq!(neg_material,cpu_material,"Clearing shadow packet must not change material flags");
    let neg_delta=hdr_max_abs_delta(&cpu_hdr,&neg_hdr);
    let neg_changed=hdr_changed_pixels(&cpu_hdr,&neg_hdr,HDR_TOL);
    assert!(neg_changed>=NEG_MIN_CHANGED,
        "Compare must be sensitive to missing shadow packet: changed={neg_changed} max|Δ|={neg_delta} (need ≥{NEG_MIN_CHANGED})");

    rigid.commit(rigid_frame);character.commit(uniforms);
    device.poll(wgpu::Maintain::Wait);
    let validation=pollster::block_on(device.pop_error_scope());assert!(validation.is_none(),"{validation:?}");
    let errors=errors.lock().unwrap().clone();assert!(errors.is_empty(),"{errors:?}");
    println!("{}",serde_json::json!({
        "backend":format!("{:?}",info.backend),"adapter":info.name,
        "cpu_character_pixels":cpu_character_pixels,"gpu_character_pixels":gpu_character_pixels,
        "neg_character_pixels":neg_character_pixels,
        "hdr_tol":HDR_TOL,"cpu_vs_gpu_hdr_max_abs_delta":hdr_delta,"cpu_vs_gpu_hdr_changed":hdr_changed,
        "neg_hdr_max_abs_delta":neg_delta,"neg_hdr_changed":neg_changed,"neg_min_changed":NEG_MIN_CHANGED,
        "refit_output_floats":stats.output_floats,"refit_host_encode_ms":stats.host_encode_ms,
        "ordinary_accepted":false,"performance_accepted":false,
        "scope":"Forest fog-off fixed pose/camera; CPU upload vs encode_into before Pro graph; not FPS"
    }));
}
