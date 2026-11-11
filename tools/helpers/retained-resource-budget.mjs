import assert from 'node:assert/strict';

const formatBytes={r8unorm:1,rg8unorm:2,r16float:2,rg16float:4,r32float:4,rg32float:8,
  rgba16float:8,rgba32float:16,rgba8unorm:4,'rgba8unorm-srgb':4,bgra8unorm:4,
  'bgra8unorm-srgb':4,depth32float:4,depth24plus:4,'depth24plus-stencil8':8};
const positive=n=>{assert.ok(Number.isSafeInteger(n)&&n>0,'Positive resource extent required');return n;};

/** Logical descriptor bytes only: excludes driver padding, pipelines and residency. */
export function retainedDescriptorBytes(kind,descriptor){
  if(kind==='buffer'){assert.ok(Number.isSafeInteger(descriptor.size)&&descriptor.size>=0,'Nonnegative buffer size required');return descriptor.size;}
  assert.equal(kind,'texture');const bpp=formatBytes[descriptor.format];assert.ok(bpp,'Known retained texture format required');
  const size=descriptor.size;
  let width=positive(Array.isArray(size)?size[0]:size.width);
  let height=positive((Array.isArray(size)?size[1]:size.height)??1);
  let depth=positive((Array.isArray(size)?size[2]:size.depthOrArrayLayers)??1);
  const levels=positive(descriptor.mipLevelCount??1),samples=positive(descriptor.sampleCount??1);let bytes=0;
  assert.ok(levels<=32,'Bounded mip count required');
  for(let level=0;level<levels;level++){
    bytes+=width*height*depth*samples*bpp;
    width=Math.max(1,Math.floor(width/2));height=Math.max(1,Math.floor(height/2));
    if(descriptor.dimension==='3d')depth=Math.max(1,Math.floor(depth/2));
  }
  assert.ok(Number.isSafeInteger(bytes)&&bytes>0);return bytes;
}

export function createRetainedResourceBudget({limitBytes}){
  positive(limitBytes);const live=new Map();let liveBytes=0,peakBytes=0,created=0,destroyed=0;
  return{
    create(factory,kind,descriptor){
      const bytes=retainedDescriptorBytes(kind,descriptor);
      assert.ok(liveBytes+bytes<=limitBytes,'Retained pair logical resource budget exceeded');
      const resource=factory(descriptor),destroy=resource.destroy.bind(resource);
      assert.ok(!live.has(resource),'Resource identity must be unique');
      live.set(resource,{kind,label:descriptor.label??null,bytes});liveBytes+=bytes;created++;peakBytes=Math.max(peakBytes,liveBytes);
      Object.defineProperty(resource,'destroy',{value(){
        if(!live.has(resource))return;
        live.delete(resource);liveBytes-=bytes;destroyed++;destroy();
      }});
      return resource;
    },
    snapshot(){return{scope:'Logical buffer/texture descriptor bytes, not actual VRAM usage',limitBytes,liveBytes,peakBytes,created,destroyed,
      live:Array.from(live.values(),row=>({...row}))};},
  };
}
