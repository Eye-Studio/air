//! Opt-in isolated shared-fog execution, not native forest/image/FPS admission.
use super::LocalFog;
use std::sync::{Arc, Mutex};

fn half(word: u16) -> f64 {
    let sign=if word&0x8000!=0 {-1.} else {1.};
    let exponent=(word>>10)&31;let fraction=(word&1023) as f64;
    sign*match exponent {
        0=>fraction*2f64.powi(-24),
        31=>if fraction==0. {f64::INFINITY} else {f64::NAN},
        _=>(1.+fraction/1024.)*2f64.powi(exponent as i32-15),
    }
}
fn nearest_positive_half(value: f64) -> f64 {
    // Independent exhaustive nearest representable output; only three scalars.
    half((0u16..=0x7bff).min_by(|a,b|
        (half(*a)-value).abs().total_cmp(&(half(*b)-value).abs())).unwrap())
}
fn image(device: &wgpu::Device,w:u32,h:u32,format:wgpu::TextureFormat)->wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label:Some("local-fog-test"),size:wgpu::Extent3d {width:w,height:h,depth_or_array_layers:1},
        mip_level_count:1,sample_count:1,dimension:wgpu::TextureDimension::D2,format,
        usage:wgpu::TextureUsages::TEXTURE_BINDING|wgpu::TextureUsages::COPY_DST|wgpu::TextureUsages::COPY_SRC,
        view_formats:&[],
    })
}
fn upload(queue:&wgpu::Queue,color:&wgpu::Texture,depth:&wgpu::Texture){
    let pixel=[0x4000u16,0x3c00,0x3800,0x35ec]; // RGB 2/1/.5; half(.37) alpha.
    let colors=pixel.into_iter().flat_map(u16::to_le_bytes).collect::<Vec<_>>()
        .repeat((color.width()*color.height()) as usize);
    let depths=[0f32,1.,0.,100.].into_iter().flat_map(f32::to_le_bytes).collect::<Vec<_>>()
        .repeat((depth.width()*depth.height()) as usize);
    for (texture,bytes,bpp) in [(color,colors,8),(depth,depths,16)] {
        queue.write_texture(texture.as_image_copy(),&bytes,wgpu::TexelCopyBufferLayout {
            offset:0,bytes_per_row:Some(texture.width()*bpp),rows_per_image:Some(texture.height()),
        },texture.size());
    }
}
fn packet(width:u32,height:u32,extinction:f32)->[f32;32]{
    let mut f=[0.;32];for (i,v) in [0,0,width,height].into_iter().enumerate(){f[i]=f32::from_bits(v);}
    f[10]=1./250.;f[12]=1./250.;f[17]=1./250.;
    f[20..24].copy_from_slice(&[0.8,0.7,extinction,1e7]);
    f[24..27].copy_from_slice(&[0.10,0.13,0.15]);f
}
struct Readback {buffer:wgpu::Buffer,row:u32,width:u32,height:u32}
fn capture(device:&wgpu::Device,encoder:&mut wgpu::CommandEncoder,texture:&wgpu::Texture)->Readback{
    let row=(texture.width()*8).div_ceil(256)*256;
    let buffer=device.create_buffer(&wgpu::BufferDescriptor {
        label:Some("local-fog-readback"),size:row as u64*texture.height() as u64,
        usage:wgpu::BufferUsages::COPY_DST|wgpu::BufferUsages::MAP_READ,mapped_at_creation:false,
    });
    encoder.copy_texture_to_buffer(texture.as_image_copy(),wgpu::TexelCopyBufferInfo {
        buffer:&buffer,layout:wgpu::TexelCopyBufferLayout {offset:0,bytes_per_row:Some(row),rows_per_image:Some(texture.height())},
    },texture.size());
    Readback {buffer,row,width:texture.width(),height:texture.height()}
}
fn mapped(device:&wgpu::Device,read:&Readback)->Vec<u8>{
    let (tx,rx)=std::sync::mpsc::channel();
    read.buffer.slice(..).map_async(wgpu::MapMode::Read,move |r|{let _=tx.send(r);});
    device.poll(wgpu::Maintain::Wait);
    rx.recv_timeout(std::time::Duration::from_secs(10)).unwrap().unwrap();
    let bytes={let mapping=read.buffer.slice(..).get_mapped_range();
        mapping.chunks_exact(read.row as usize).flat_map(|row|row[..read.width as usize*8].iter().copied()).collect()};
    read.buffer.unmap();bytes
}

#[test]
#[ignore="Actual local fog core, immutable captures and resize; AIR_GPU_BACKEND required"]
fn native_local_fog_gpu(){
    let backend=match std::env::var("AIR_GPU_BACKEND").as_deref(){
        Ok("vulkan")=>wgpu::Backends::VULKAN,Ok("dx12")=>wgpu::Backends::DX12,
        _=>panic!("Set AIR_GPU_BACKEND=vulkan or dx12"),
    };
    let mut setup=super::super::instance::descriptor().unwrap();setup.descriptor.backends=backend;
    let instance=wgpu::Instance::new(&setup.descriptor);
    let adapter=pollster::block_on(instance.request_adapter(&Default::default())).expect("Actual GPU adapter");
    let info=adapter.get_info();assert_ne!(info.device_type,wgpu::DeviceType::Cpu,"No software fallback qualification");
    let (device,queue)=pollster::block_on(adapter.request_device(&Default::default(),None)).unwrap();
    let errors=Arc::new(Mutex::new(Vec::<String>::new()));let uncaught=errors.clone();
    device.on_uncaptured_error(Box::new(move |e|uncaught.lock().unwrap().push(e.to_string())));
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let mut fog=pollster::block_on(LocalFog::new(&device)).unwrap();
    let a=image(&device,32,16,wgpu::TextureFormat::Rgba16Float);
    let a_depth=image(&device,32,16,wgpu::TextureFormat::Rgba32Float);
    let b=image(&device,13,9,wgpu::TextureFormat::Rgba16Float);
    let b_depth=image(&device,13,9,wgpu::TextureFormat::Rgba32Float);
    upload(&queue,&a,&a_depth);upload(&queue,&b,&b_depth);
    let extinction=(-0.01f64.ln()/100.) as f32;
    let mut encoder=device.create_command_encoder(&Default::default());
    fog.encode(&device,&mut encoder,&a,&a_depth,&packet(32,16,extinction)).unwrap();
    let nonzero=capture(&device,&mut encoder,&a);
    fog.encode(&device,&mut encoder,&a,&a_depth,&packet(32,16,0.)).unwrap();
    let zero_after=capture(&device,&mut encoder,&a);
    // Replaces the owner's old scratch before any command has been submitted.
    fog.encode(&device,&mut encoder,&b,&b_depth,&packet(13,9,extinction)).unwrap();
    let resized=capture(&device,&mut encoder,&b);
    queue.submit([encoder.finish()]);device.poll(wgpu::Maintain::Wait);
    let (first,second,third)=(mapped(&device,&nonzero),mapped(&device,&zero_after),mapped(&device,&resized));
    assert_eq!(first,second,"Zero extinction must preserve the already-fogged image exactly");
    let source=[0.10,0.13,0.15];let input=[2.,1.,0.5];
    let expected=std::array::from_fn::<_,3,_>(|i|nearest_positive_half(input[i]*0.01+source[i]*0.99));
    let mut max_error=0f64;let mut checked=0;
    for (read,bytes) in [(&nonzero,&first),(&zero_after,&second),(&resized,&third)]{
        assert_eq!(bytes.len(),(read.width*read.height*8) as usize);
        for pixel in bytes.chunks_exact(8){
            for c in 0..3 {
                let actual=half(u16::from_le_bytes([pixel[c*2],pixel[c*2+1]]));
                let error=(actual-expected[c]).abs();max_error=max_error.max(error);
                // One F16 output ULP at these values permits shader F32 rounding,
                // but decisively rejects an overwritten zero-extinction UBO.
                assert!(actual.is_finite()&&error<=1./8192.,"channel {c}: {actual} vs {}",expected[c]);
            }
            assert_eq!(u16::from_le_bytes([pixel[6],pixel[7]]),0x35ec,"Alpha must stay bit-exact");checked+=1;
        }
    }
    device.poll(wgpu::Maintain::Wait);
    let validation=pollster::block_on(device.pop_error_scope());assert!(validation.is_none(),"{validation:?}");
    let uncaught=errors.lock().unwrap().clone();assert!(uncaught.is_empty(),"{uncaught:?}");
    println!("{}",serde_json::json!({"backend":format!("{:?}",info.backend),"adapter":info.name,
        "checked_pixels":checked,"max_half_error":max_error,"alpha_bits":0x35ec,
        "immutable_uniforms":true,"scratch_resize_before_submit":true,"validation_errors":0,
        "ordinary_accepted":false,"quality_accepted":false,"performance_accepted":false}));
}
