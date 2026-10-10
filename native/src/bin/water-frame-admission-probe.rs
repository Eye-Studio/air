//! Execute the exact shared admission shaders, not a numerical reimplementation.
use wgpu::util::DeviceExt;

fn main() { pollster::block_on(run()); }

async fn run() {
    let args: Vec<_> = std::env::args().collect();
    let directory = args.get(1).expect("shader directory");
    let scalar_mode = args.get(3).map(String::as_str) == Some("buffer");
    let backend = match args.get(2).map(String::as_str) {
        Some("vulkan") => wgpu::Backends::VULKAN,
        Some("dx12") => wgpu::Backends::DX12,
        _ => panic!("explicit vulkan/dx12 backend required"),
    };
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor { backends: backend, ..Default::default() });
    let adapter = instance.request_adapter(&Default::default()).await.expect("adapter");
    let (device, queue) = adapter.request_device(&Default::default(), None).await.unwrap();
    println!("Adapter: {:?}", adapter.get_info());
    device.push_error_scope(wgpu::ErrorFilter::Validation);
    let pipeline = |name: &str| {
        let source = std::fs::read_to_string(format!("{directory}/water-frame-admission-{name}.wgsl")).unwrap();
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some(name), source: wgpu::ShaderSource::Wgsl(source.into()),
        });
        device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(name), layout: None, module: &module,
            entry_point: Some(&format!("{name}Main")), compilation_options: Default::default(), cache: None,
        })
    };
    let reduce = pipeline("reduce"); let compose = pipeline("compose"); let prepare = pipeline("preparePost");
    let diagnose = pipeline("diagnose");
    let scalar_pipeline = if scalar_mode {Some(pipeline("bufferReduce"))} else {None};
    let width = 19; let height = 13;
    let extent = wgpu::Extent3d { width, height, depth_or_array_layers: 1 };
    let texture = |format| device.create_texture(&wgpu::TextureDescriptor {
        label: None, size: extent, mip_level_count: 1, sample_count: 1,
        dimension: wgpu::TextureDimension::D2, format,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::STORAGE_BINDING
            | wgpu::TextureUsages::COPY_DST | wgpu::TextureUsages::COPY_SRC, view_formats: &[],
    });
    let status = texture(wgpu::TextureFormat::Rgba32Uint);
    let candidate = texture(wgpu::TextureFormat::Rgba16Float);
    let previous = texture(wgpu::TextureFormat::Rgba16Float);
    let accumulated = texture(wgpu::TextureFormat::Rgba16Float);
    let output = texture(wgpu::TextureFormat::Rgba16Float);
    let history = texture(wgpu::TextureFormat::Rgba16Float);
    let views = [&candidate, &previous, &accumulated, &output, &history].map(|t| t.create_view(&Default::default()));
    let flag = device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 8,
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false });
    let scalar_status = scalar_pipeline.as_ref().map(|_| device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("scalar-compute-status"), size: 4,
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false,
    }));
    let scalar_group = scalar_pipeline.as_ref().map(|pipeline| device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None, layout: &pipeline.get_bind_group_layout(0), entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: scalar_status.as_ref().unwrap().as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: flag.as_entire_binding() },
        ],
    }));
    let census = device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 32,
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false });
    let post = device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 208,
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::UNIFORM
            | wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false });
    let rects = [[0u32, 0, 7, height], [7u32, 0, 12, height]].map(|r| device.create_buffer_init(
        &wgpu::util::BufferInitDescriptor { label: None, contents: bytemuck::cast_slice(&r), usage: wgpu::BufferUsages::UNIFORM }));
    let sv = status.create_view(&Default::default());
    let reduce_groups = rects.iter().map(|r| device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None, layout: &reduce.get_bind_group_layout(0), entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&sv) },
            wgpu::BindGroupEntry { binding: 1, resource: flag.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 2, resource: r.as_entire_binding() },
        ],
    })).collect::<Vec<_>>();
    let diagnostic_groups = rects.iter().map(|r| device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None, layout: &diagnose.get_bind_group_layout(0), entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&sv) },
            wgpu::BindGroupEntry { binding: 1, resource: census.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 2, resource: r.as_entire_binding() },
        ],
    })).collect::<Vec<_>>();
    let outside_rect=device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: None, contents: bytemuck::cast_slice(&[width,0,1,height]), usage: wgpu::BufferUsages::UNIFORM,
    });
    let outside_group=device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None, layout: &diagnose.get_bind_group_layout(0), entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&sv) },
            wgpu::BindGroupEntry { binding: 1, resource: census.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 2, resource: outside_rect.as_entire_binding() },
        ],
    });
    let mut entries = vec![wgpu::BindGroupEntry { binding: 0, resource: flag.as_entire_binding() }];
    entries.extend(views.iter().enumerate().map(|(i,v)| wgpu::BindGroupEntry {
        binding: (i+1) as u32, resource: wgpu::BindingResource::TextureView(v),
    }));
    let compose_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None, layout: &compose.get_bind_group_layout(0), entries: &entries,
    });
    let prepare_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None, layout: &prepare.get_bind_group_layout(0), entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: flag.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: post.as_entire_binding() },
        ],
    });
    let upload_color = |texture: &wgpu::Texture, value: u16| {
        let data = vec![value; (width*height*4) as usize];
        queue.write_texture(texture.as_image_copy(), bytemuck::cast_slice(&data),
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(width*8), rows_per_image: Some(height) }, extent);
    };
    upload_color(&previous, 0x3800); // .5 in half precision
    upload_color(&accumulated, 0x3400); // .25, deliberately distinct accepted history
    let readback = device.create_buffer(&wgpu::BufferDescriptor { label: None,
        size: (256*height*2+248) as u64, usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false });
    let mut expected_color = 0x3800u16; let mut expected_history = 0x3400u16; let mut was_rejected = false;
    // Each eye, invalid states, tail texels, accept-after-reject and frame reset.
    let cases = if scalar_mode {vec![(0u32,false),(1,true),(0,false),(2,true),(u32::MAX,true),(0,true),(0,false)]}
        else {vec![(4u32,true), (0,false), (4,true), (0,true), (5,true), (u32::MAX,true), (1,false), (2,false), (3,false), (6,true), (5,true), (5,true), (1,false)]};
    for (case, &(bad, reject)) in cases.iter().enumerate() {
        let mut values = vec![0u32; (width*height*4) as usize];
        for (i,pixel) in values.chunks_exact_mut(4).enumerate() { pixel[0]=1+(i%3) as u32; }
        let single_view=case==cases.len()-1;
        if single_view {for (i,pixel) in values.chunks_exact_mut(4).enumerate() {
            if i%width as usize>=7 {pixel[0]=0;}
        }}
        if reject && (!scalar_mode || bad==0) { let x=if case%2==0 {0} else {width-1};let i=((height-1)*width+x) as usize*4;values[i]=bad;
            if bad==5&&case>=10{values[i+2]=0x44524354;values[i+3]=if case%2==0{1}else{3};}
        }
        queue.write_texture(status.as_image_copy(),bytemuck::cast_slice(&values),
            wgpu::TexelCopyBufferLayout {offset:0,bytes_per_row:Some(width*16),rows_per_image:Some(height)},extent);
        let value = if case%2==0 {0x3c00} else {0x4000}; //1 or2, exact half
        upload_color(&candidate,value);
        let mut post_values=[0.0f32;52];post_values[8]=0.25;
        queue.write_buffer(&post,0,bytemuck::cast_slice(&post_values));
        if let Some(status)=&scalar_status {queue.write_buffer(status,0,bytemuck::bytes_of(&bad));}
        let mut encoder=device.create_command_encoder(&Default::default());
        encoder.clear_buffer(&flag,0,Some(4));
        encoder.clear_buffer(&census,0,Some(32));
        for (eye,group) in reduce_groups.iter().enumerate() {
            if single_view&&eye==1 {continue;}
            let mut pass=encoder.begin_compute_pass(&Default::default());pass.set_pipeline(&reduce);
            pass.set_bind_group(0,group,&[]);pass.dispatch_workgroups(if eye==0 {1} else {2},2,1);
        }
        if let (Some(pipeline),Some(group))=(&scalar_pipeline,&scalar_group) {
            let mut pass=encoder.begin_compute_pass(&Default::default());pass.set_pipeline(pipeline);
            pass.set_bind_group(0,group,&[]);pass.dispatch_workgroups(1,1,1);
        }
        for (eye,group) in diagnostic_groups.iter().enumerate() {
            if single_view&&eye==1 {continue;}
            let mut pass=encoder.begin_compute_pass(&Default::default());pass.set_pipeline(&diagnose);
            pass.set_bind_group(0,group,&[]);pass.dispatch_workgroups(if eye==0 {1} else {2},2,1);
        }
        if case==0 && !scalar_mode {
            let mut pass=encoder.begin_compute_pass(&Default::default());pass.set_pipeline(&diagnose);
            pass.set_bind_group(0,&outside_group,&[]);pass.dispatch_workgroups(1,2,1);
        }
        {let mut pass=encoder.begin_compute_pass(&Default::default());pass.set_pipeline(&prepare);
            pass.set_bind_group(0,&prepare_group,&[]);pass.dispatch_workgroups(1,1,1);}
        {let mut pass=encoder.begin_compute_pass(&Default::default());pass.set_pipeline(&compose);
            pass.set_bind_group(0,&compose_group,&[]);pass.dispatch_workgroups(3,2,1);}
        encoder.copy_texture_to_texture(output.as_image_copy(),previous.as_image_copy(),extent);
        encoder.copy_texture_to_texture(history.as_image_copy(),accumulated.as_image_copy(),extent);
        for (i,t) in [&output,&history].iter().enumerate() {
            encoder.copy_texture_to_buffer(t.as_image_copy(),wgpu::TexelCopyBufferInfo {buffer:&readback,
                layout:wgpu::TexelCopyBufferLayout {offset:(i as u32*256*height) as u64,
                    bytes_per_row:Some(256),rows_per_image:Some(height)}},extent);
        }
        let offset=(256*height*2) as u64;
        encoder.copy_buffer_to_buffer(&flag,0,&readback,offset,8);
        encoder.copy_buffer_to_buffer(&post,0,&readback,offset+8,208);
        encoder.copy_buffer_to_buffer(&census,0,&readback,offset+216,32);
        queue.submit([encoder.finish()]);
        let (tx,rx)=std::sync::mpsc::channel();
        readback.slice(..).map_async(wgpu::MapMode::Read,move |result| tx.send(result).unwrap());
        device.poll(wgpu::Maintain::Wait);rx.recv().unwrap().unwrap();
        let bytes=readback.slice(..).get_mapped_range();
        if !reject {expected_color=value;expected_history=value;}
        for (i,expected) in [expected_color,expected_history].iter().enumerate() {
            for y in 0..height as usize {for x in 0..width as usize {for channel in 0..4 {
                let j=i*256*height as usize+y*256+x*8+channel*2;
                assert_eq!(u16::from_le_bytes(bytes[j..j+2].try_into().unwrap()),*expected,"case{case} texture{i} pixel{x},{y}");
            }}}
        }
        let offset=offset as usize;
        for j in 0..2 {assert_eq!(u32::from_le_bytes(bytes[offset+j*4..offset+j*4+4].try_into().unwrap()),u32::from(reject));}
        let f32_at=|i:usize| f32::from_le_bytes(bytes[offset+8+i*4..offset+12+i*4].try_into().unwrap());
        assert_eq!(f32_at(8),if was_rejected {1.0} else {0.25});
        assert_eq!(f32_at(9),if was_rejected {1.0} else {0.0});
        for i in 0..52 {if i!=8&&i!=9 {assert_eq!(f32_at(i),post_values[i]);}}
        let mut expected_counts=[0u32;8];
        if case==0 && !scalar_mode {expected_counts[7]=height;}
        for (i,pixel) in values.chunks_exact(4).enumerate() {
            if !single_view || i%(width as usize)<7 {
                expected_counts[pixel[0].min(6) as usize]+=1;
            }
        }
        for (i,expected) in expected_counts.iter().enumerate() {
            let j=offset+216+i*4;
            assert_eq!(u32::from_le_bytes(bytes[j..j+4].try_into().unwrap()),*expected,"case{case} census bin{i}");
        }
        was_rejected=reject;drop(bytes);readback.unmap();
    }
    if !scalar_mode {verify_direct_bridge(&device,&queue,directory).await;}
    assert!(device.pop_error_scope().await.is_none(),"GPU validation");
    println!("PASS {} paired-eye cases, scalarMode={scalar_mode}, exact status census, accepted color/history preservation and next-frame reset; not lake image/FPS",cases.len());
}

async fn verify_direct_bridge(device:&wgpu::Device,queue:&wgpu::Queue,directory:&str){
    const TAG:u32=0x44524354;
    let good=[0.25f32,0.5,1.0,100_000_000.0];
    let cases=vec![
        ([1,0,0,0],good,true,true),([2,1,2,0],good,true,true),([3,0,0,0],good,true,true),
        ([5,0,TAG,1],good,true,false),([5,1,TAG,3],good,true,false),
        ([5,0,0,0],good,false,false),([5,0,2,0],good,false,false),
        ([5,2,TAG,1],good,false,false),([5,0,TAG,2],good,false,false),
        ([4,0,TAG,1],good,false,false),([0,0,TAG,1],good,false,false),
        ([6,0,TAG,1],good,false,false),([5,0,TAG+1,1],good,false,false),
        ([5,0,TAG,1],[f32::NAN,0.5,1.0,1.0],false,false),
        ([5,0,TAG,1],[f32::INFINITY,0.5,1.0,1.0],false,false),
        ([5,0,TAG,1],[-1.0,0.5,1.0,1.0],false,false),
        ([5,0,TAG,1],[65505.0,0.5,1.0,1.0],false,false),
        ([5,0,TAG,1],[65504.0,0.5,1.0,1.0],true,false),
    ];
    let extent=wgpu::Extent3d{width:32,height:1,depth_or_array_layers:1};
    let texture=|format|device.create_texture(&wgpu::TextureDescriptor{label:None,size:extent,mip_level_count:1,sample_count:1,
        dimension:wgpu::TextureDimension::D2,format,usage:wgpu::TextureUsages::TEXTURE_BINDING|wgpu::TextureUsages::STORAGE_BINDING|wgpu::TextureUsages::COPY_SRC|wgpu::TextureUsages::COPY_DST,view_formats:&[]});
    let color=texture(wgpu::TextureFormat::Rgba32Float);let status=texture(wgpu::TextureFormat::Rgba32Uint);
    let output=texture(wgpu::TextureFormat::Rgba16Float);
    let mut colors=vec![0f32;128];let mut statuses=vec![0u32;128];
    for(i,(s,c,_,_))in cases.iter().enumerate(){statuses[i*4..i*4+4].copy_from_slice(s);colors[i*4..i*4+4].copy_from_slice(c);}
    for(tex,bytes)in [(&color,bytemuck::cast_slice(&colors)),(&status,bytemuck::cast_slice(&statuses))]{
        queue.write_texture(tex.as_image_copy(),bytes,wgpu::TexelCopyBufferLayout{offset:0,bytes_per_row:Some(512),rows_per_image:Some(1)},extent);
    }
    let rect=device.create_buffer_init(&wgpu::util::BufferInitDescriptor{label:None,contents:bytemuck::cast_slice(&[0u32,0,32,1]),usage:wgpu::BufferUsages::UNIFORM});
    let staging=device.create_buffer(&wgpu::BufferDescriptor{label:None,size:768,usage:wgpu::BufferUsages::COPY_DST|wgpu::BufferUsages::MAP_READ,mapped_at_creation:false});
    for direct in [false,true]{
        let filename=if direct{"terrain-water-primary-direct-present.wgsl"}else{"terrain-water-primary-present.wgsl"};
        let module=device.create_shader_module(wgpu::ShaderModuleDescriptor{label:Some(filename),source:wgpu::ShaderSource::Wgsl(std::fs::read_to_string(format!("{directory}/{filename}")).unwrap().into())});
        let pipeline=device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor{label:None,layout:None,module:&module,entry_point:Some("presentPrimaryMain"),compilation_options:Default::default(),cache:None});
        let cv=color.create_view(&Default::default());let sv=status.create_view(&Default::default());let ov=output.create_view(&Default::default());
        let group=device.create_bind_group(&wgpu::BindGroupDescriptor{label:None,layout:&pipeline.get_bind_group_layout(0),entries:&[
            wgpu::BindGroupEntry{binding:0,resource:wgpu::BindingResource::TextureView(&cv)},wgpu::BindGroupEntry{binding:1,resource:wgpu::BindingResource::TextureView(&sv)},
            wgpu::BindGroupEntry{binding:2,resource:rect.as_entire_binding()},wgpu::BindGroupEntry{binding:3,resource:wgpu::BindingResource::TextureView(&ov)}]});
        let mut encoder=device.create_command_encoder(&Default::default());
        {let mut pass=encoder.begin_compute_pass(&Default::default());pass.set_pipeline(&pipeline);pass.set_bind_group(0,&group,&[]);pass.dispatch_workgroups(4,1,1);}
        encoder.copy_texture_to_buffer(output.as_image_copy(),wgpu::TexelCopyBufferInfo{buffer:&staging,layout:wgpu::TexelCopyBufferLayout{offset:0,bytes_per_row:Some(256),rows_per_image:Some(1)}},extent);
        encoder.copy_texture_to_buffer(status.as_image_copy(),wgpu::TexelCopyBufferInfo{buffer:&staging,layout:wgpu::TexelCopyBufferLayout{offset:256,bytes_per_row:Some(512),rows_per_image:Some(1)}},extent);
        queue.submit([encoder.finish()]);
        let(tx,rx)=std::sync::mpsc::channel();staging.slice(..).map_async(wgpu::MapMode::Read,move|r|tx.send(r).unwrap());device.poll(wgpu::Maintain::Wait);rx.recv().unwrap().unwrap();
        let bytes=staging.slice(..).get_mapped_range();
        assert_eq!(&bytes[256..],bytemuck::cast_slice::<u32,u8>(&statuses),"DIRECT bridge changed optical status");
        for i in 0..32usize{
            let expected=if let Some((_,c,d,s))=cases.get(i){if if direct{*d}else{*s}{[if c[0]==65504.0{0x7bff}else{0x3400},0x3800,0x3c00,0x3c00]}else{[0;4]}}else{[0;4]};
            for k in 0..4{assert_eq!(u16::from_le_bytes(bytes[i*8+k*2..i*8+k*2+2].try_into().unwrap()),expected[k],"bridge direct={direct} case{i} channel{k}");}
        }
        drop(bytes);staging.unmap();
    }
    println!("PASS {} exact direct-ready/strict bridge cases; all optical statuses unchanged, no full lake/FPS",cases.len());
}
