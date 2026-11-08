/** Surface-guided accumulation of one physical lens sample per frame. Guides
 * MUST be central-ray geometry; stochastic sample depth biases aperture means.
 * Current reactive input must cover the complete optical support footprint. */
export function createOpticalTemporalResolveWGSL() {
  return `
struct TemporalSettings {
  extent:vec2u, maxHistory:u32, historyValid:u32,
  depthAbsolute:f32, depthRelative:f32, normalCosine:f32, cocTolerance:f32,
}
@group(0) @binding(0) var<uniform> settings:TemporalSettings;
@group(0) @binding(1) var currentSample:texture_2d<f32>;
// Guide: current forward depth, expected prior forward depth, signed CoC, key.
@group(0) @binding(2) var currentGuide:texture_2d<f32>;
@group(0) @binding(3) var currentNormal:texture_2d<f32>;
@group(0) @binding(4) var currentMotion:texture_2d<f32>;
@group(0) @binding(5) var currentReactive:texture_2d<f32>;
@group(0) @binding(6) var previousMean:texture_2d<f32>;
@group(0) @binding(7) var previousGuide:texture_2d<f32>;
@group(0) @binding(8) var previousNormal:texture_2d<f32>;
@group(0) @binding(9) var previousReactive:texture_2d<f32>;
@group(0) @binding(10) var nextMean:texture_storage_2d<rgba32float,write>;
@group(0) @binding(11) var nextGuide:texture_storage_2d<rgba32float,write>;
@group(0) @binding(12) var nextNormal:texture_storage_2d<rgba16float,write>;
@group(0) @binding(13) var nextReactive:texture_storage_2d<rgba8unorm,write>;

fn finite4(v:vec4f)->bool {return all(abs(v)<=vec4f(1e30));}
fn validGuide(g:vec4f,n:vec4f)->bool {
  if(!finite4(g)||!finite4(n)||g.x<0.0||g.y<0.0||g.w<0.0||g.w>=16777216.0||floor(g.w)!=g.w){return false;}
  if(g.x==0.0){return g.w==0.0;}
  let length2=dot(n.xyz,n.xyz);
  return g.w>0.0&&length2>0.9&&length2<1.1;
}
fn compatible(g:vec4f,n:vec4f,old:vec4f,oldN:vec4f)->bool {
  if(!validGuide(old,oldN)||g.w!=old.w){return false;}
  if((g.x==0.0)!=(old.x==0.0)){return false;}
  if(g.x>0.0) {
    if(g.y<=0.0||abs(old.x-g.y)>max(settings.depthAbsolute,settings.depthRelative*g.y)){return false;}
    if(dot(n.xyz,oldN.xyz)<settings.normalCosine){return false;}
  }
  if((g.z<0.0&&old.z>0.0)||(g.z>0.0&&old.z<0.0)||abs(g.z-old.z)>settings.cocTolerance){return false;}
  return true;
}
@compute @workgroup_size(8,8)
fn opticalTemporalMain(@builtin(global_invocation_id) id:vec3u) {
  if(id.z!=0u||any(id.xy>=settings.extent)){return;}
  let dims=settings.extent;
  if(any(textureDimensions(currentSample)!=dims)||any(textureDimensions(currentGuide)!=dims)||
    any(textureDimensions(currentNormal)!=dims)||any(textureDimensions(currentMotion)!=dims)||
    any(textureDimensions(currentReactive)!=dims)||any(textureDimensions(previousMean)!=dims)||
    any(textureDimensions(previousGuide)!=dims)||any(textureDimensions(previousNormal)!=dims)||
    any(textureDimensions(previousReactive)!=dims)||any(textureDimensions(nextMean)!=dims)||
    any(textureDimensions(nextGuide)!=dims)||any(textureDimensions(nextNormal)!=dims)||
    any(textureDimensions(nextReactive)!=dims)){return;}
  let p=vec2i(id.xy); let sample=textureLoad(currentSample,p,0);
  let g=textureLoad(currentGuide,p,0); let n=textureLoad(currentNormal,p,0);
  let m=textureLoad(currentMotion,p,0); let reactive=textureLoad(currentReactive,p,0).r;
  let good=finite4(sample)&&validGuide(g,n);
  let rejected=!good||!(reactive<=0.0)||!finite4(m)||m.z<0.5||m.w>0.5;
  var sum=vec3f(0.0); var count=0.0; var weight=0.0;
  if(!rejected&&settings.historyValid==1u&&settings.maxHistory>=2u&&settings.maxHistory<=64u) {
    let position=vec2f(id.xy)-m.xy;
    // Bounds before integer conversion also reject huge velocities safely.
    if(all(position>vec2f(-1.0))&&all(position<vec2f(dims))) {
      let base=vec2i(floor(position)); let f=fract(position);
      for(var y=0;y<2;y++){for(var x=0;x<2;x++){
        let q=base+vec2i(x,y); let w=select(1.0-f.x,f.x,x==1)*select(1.0-f.y,f.y,y==1);
        if(w<=0.0||any(q<vec2i(0))||any(q>=vec2i(dims))){continue;}
        let r=textureLoad(previousReactive,q,0).r;
        if(!(r<=0.0)){continue;}
        let old=textureLoad(previousGuide,q,0); let oldN=textureLoad(previousNormal,q,0);
        if(!compatible(g,n,old,oldN)){continue;}
        let mean=textureLoad(previousMean,q,0);
        if(!finite4(mean)||mean.w<1.0||mean.w>f32(settings.maxHistory)){continue;}
        sum+=mean.rgb*(w*mean.w); count+=w*mean.w; weight+=w;
      }}
    }
  }
  var result=vec4f(0.0);
  if(good) {
    result=vec4f(sample.rgb,1.0);
    // Do not let a tiny surviving tap carry an entire old aperture estimate.
    if(weight>=0.5&&count>0.0) {
      let history=min(count/weight,f32(settings.maxHistory-1u));
      result=vec4f((sum/count*history+sample.rgb)/(history+1.0),history+1.0);
    }
  }
  textureStore(nextMean,p,result);
  textureStore(nextGuide,p,select(vec4f(0.0),g,good));
  textureStore(nextNormal,p,select(vec4f(0.0),n,good));
  textureStore(nextReactive,p,vec4f(select(0.0,1.0,rejected),0.0,0.0,1.0));
}
`;
}

/** Keep the original HDR alpha (transport distance), not temporal sample count. */
export function createOpticalTemporalDisplayWGSL() {
  return `
@group(0) @binding(0) var mean:texture_2d<f32>;
@group(0) @binding(1) var sample:texture_2d<f32>;
@group(0) @binding(2) var display:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8)
fn opticalTemporalDisplayMain(@builtin(global_invocation_id) id:vec3u) {
  let dims=textureDimensions(display);
  if(id.z!=0u||any(id.xy>=dims)||any(textureDimensions(mean)!=dims)||any(textureDimensions(sample)!=dims)){return;}
  let p=vec2i(id.xy); textureStore(display,p,vec4f(textureLoad(mean,p,0).rgb,textureLoad(sample,p,0).a));
}
`;
}
