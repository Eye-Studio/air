import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {decodeHalf} from '../tools/dof-prefilter-gpu.mjs';
import {exportForestScene} from '../native/tools/export-forest-scene.mjs';
import {createLocalFogComposeWGSL} from '../shaders/webgpu/local-fog-compose.mjs';
import {RIGID_PRO_SURFACE_WGSL} from '../shaders/webgpu/rigid-pro-surface.mjs';
import {createLocalFogVolume,localFogTransmittance} from '../engine/world/local-fog-volume.mjs';
import {historicalForestFactory,restoreConstantSourceFog} from './helpers/forest-historical-source.mjs';
const root=new URL('../docs/evidence/native-forest-capture-20261108/',import.meta.url);
const load=name=>readFile(new URL(name,root));

test('native forest capture retains actual shared mesh, actor, metric geometry and CPU-qualified fog',async()=>{
  const reportBytes=await load('report.json');
  assert.equal(createHash('sha256').update(reportBytes).digest('hex'),'54e803a837eb160bf0f2f7c7cf6c9b2a34e49c0d41d38786d897d05008803c5c');
  const report=JSON.parse(reportBytes);
  assert.equal(report.execution_passed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.backend,'Vulkan');assert.equal(report.profile,'world-dry');
  assert.equal(report.trunk_colliders,624);assert.equal(report.ray_box_count,0);
  assert.equal(report.ordinary_accepted,false);assert.equal(report.performance_accepted,false);
  assert.equal(report.quality_accepted,false);assert.deepEqual(report.overrides,{aa:false,dof:false});
  assert.equal(report.total_graph_encodes,60);assert.match(report.timing_scope,/not FPS/);
  assert.deepEqual(report.captures.map(c=>c.label),['fog-off','fog-on','fog-off-return']);
  for(const [name,pin]of Object.entries(report.pins)){
    assert.doesNotMatch(name,/[/\\]|^\./);
    const bytes=await load(name);assert.equal(bytes.length,pin.bytes,name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256,name);
  }
  const shared=exportForestScene({},historicalForestFactory()),packet=JSON.parse(await load('forest-scene.json'));
  assert.deepEqual(packet,JSON.parse(JSON.stringify(shared.packet)));assert.deepEqual(await load('forest-mesh.bin'),shared.meshBytes);
  assert.equal((await load('fog.wgsl')).toString().replaceAll('\r\n','\n'),restoreConstantSourceFog(createLocalFogComposeWGSL()));
  assert.equal((await load('rigid.wgsl')).toString().replaceAll('\r\n','\n'),RIGID_PRO_SURFACE_WGSL);
  const width=report.width,height=report.height,count=width*height;
  assert.equal(width,640);assert.equal(height,400);
  const off=await load('fog-off-hdr.bin'),on=await load('fog-on-hdr.bin');
  assert.deepEqual(await load('fog-off-return-hdr.bin'),off);
  const depth=await load('fog-off-depth.bin'),material=await load('fog-off-material.bin');
  assert.deepEqual(await load('fog-on-depth.bin'),depth);
  assert.deepEqual(await load('fog-on-material.bin'),material);
  assert.equal(off.length,count*8);assert.equal(on.length,count*8);assert.equal(depth.length,count*16);
  let trees=0,actor=0,planet=0,changed=0;
  for(let p=0;p<count;p++){
    const flags=decodeHalf(material.readUInt16LE(p*8+4));
    trees+=Number(flags===80);actor+=Number((flags&2)!==0);planet+=Number((flags&1)!==0);
    let delta=0;
    for(let c=0;c<4;c++){
      const a=decodeHalf(off.readUInt16LE(p*8+c*2)),b=decodeHalf(on.readUInt16LE(p*8+c*2));
      assert.ok(Number.isFinite(a)&&Number.isFinite(b));if(c<3)delta=Math.max(delta,Math.abs(a-b));
    }
    changed+=Number(delta>.001);assert.equal(off.readUInt16LE(p*8+6),on.readUInt16LE(p*8+6));
  }
  assert.ok(trees>0&&actor>0&&planet>0);assert.equal(changed,report.changed_pixels_threshold_0_001);
  for(const capture of report.captures){
    assert.equal(capture.tree_pixels,trees);assert.equal(capture.character_pixels,actor);assert.equal(capture.planet_pixels,planet);
    const timing=capture.gpu_timing,raw=await load(timing.raw_timestamps_file);
    assert.equal(timing.warmup_frames,4);assert.equal(timing.sample_frames,16);assert.equal(raw.length,256);
    assert.ok(Number.isFinite(timing.timestamp_period_ns)&&timing.timestamp_period_ns>0);
    const costs=[];let previous=0n;
    for(let i=0;i<16;i++){
      const begin=raw.readBigUInt64LE(i*16),end=raw.readBigUInt64LE(i*16+8);
      assert.ok(end>begin&&begin>=previous);previous=end;
      costs.push(Number(end-begin)*timing.timestamp_period_ns/1e6);
      assert.ok(Math.abs(costs[i]-timing.gpu_ms[i])<1e-9);
    }
    const sorted=costs.toSorted((a,b)=>a-b);
    for(const [actual,expected]of [[timing.median_ms,(sorted[7]+sorted[8])/2],[timing.p95_ms,sorted[15]],
      [timing.min_ms,sorted[0]],[timing.max_ms,sorted[15]]])assert.ok(Math.abs(actual-expected)<1e-9);
  }
  for(const [label,raw]of [['fog-off',off],['fog-on',on],['fog-off-return',off]]){
    const png=PNG.sync.read(await load(label+'.png'));assert.equal(png.width,width);assert.equal(png.height,height);
    for(let p=0;p<count;p++){
      assert.equal(png.data[p*4+3],255);
      for(let c=0;c<3;c++){
        const v=Math.max(0,decodeHalf(raw.readUInt16LE(p*8+c*2))),expected=Math.round(255*Math.pow(v/(v+1),.4545));
        assert.ok(Math.abs(png.data[p*4+c]-expected)<=1,'Rust F32 diagnostic transfer, not game tonemapping');
      }
    }
  }
  const bytes=await load('fog-frame.bin'),f=Array.from({length:32},(_,i)=>bytes.readFloatLE(i*4));
  assert.deepEqual([0,1,2,3].map(i=>bytes.readUInt32LE(i*4)),[0,0,width,height]);
  const fog=packet.fog,center=packet.anchor_body_relative.map((v,i)=>v+fog.center[i]);
  const volume=createLocalFogVolume({center,axes:fog.axes,radii:fog.radii,coreRadius:fog.core_radius,
    visibilityMeters:100,visibilityTransmission:Math.exp(-fog.extinction*100)});
  const unproject=v=>[0,1,2].map(k=>v.reduce((s,x,i)=>s+x*fog.radii[i]*fog.axes[i][k],0));
  const origin=unproject(f.slice(4,7)).map((v,i)=>v+center[i]);
  let probes=0;
  for(let y=10;y<height;y+=20)for(let x=16;x<width;x+=32){
    const p=y*width+x,u=(x+.5-width*.5)/height,v=(height*.5-y-.5)/height;
    const direction=unproject([0,1,2].map(i=>f[8+i]+f[20]*(u*f[12+i]+v*f[16+i])));
    const length=Math.hypot(...direction),distance=depth.readFloatLE(p*16+12);
    const t=localFogTransmittance(volume,origin,direction.map(v=>v/length),distance>0?distance:f[23]);
    for(let c=0;c<3;c++){
      const a=decodeHalf(off.readUInt16LE(p*8+c*2)),b=decodeHalf(on.readUInt16LE(p*8+c*2));
      const expected=a*t+f[24+c]*(1-t);
      assert.ok(Math.abs(b-expected)<=.00015+.002*Math.abs(expected),`fog CPU witness ${x},${y},${c}`);
    }
    probes++;
  }
  assert.equal(probes,400);
});
