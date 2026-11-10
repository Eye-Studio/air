import {createHistoricalRadiometricV2Provider} from '../../tests/helpers/historical-radiometric-provider.mjs';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from '../../tests/helpers/ray-transport.mjs';
import {useSecondarySkyOrigins} from '../../shaders/webgpu/secondary-sky-origin.mjs';
import {useSecondaryPathAtmosphere} from '../../shaders/webgpu/secondary-path-atmosphere.mjs';

/** Numeric wet continuation fixture, not geometric water expansion or a frame. */
export async function createSecondaryWaterAirFixture(){
  const archive=await readFile(new URL('../../docs/evidence/secondary-sky-origin-20261110/gpu.zip',import.meta.url));
  assert.equal(createHash('sha256').update(archive).digest('hex'),
    'e154207aa131b6c1024696acfeadb6f698d557ce72732991d81c233783e92000');
  const captured=Buffer.from(unzipSync(archive)['probe/camera.wgsl']).toString();
  let base=captured.slice(0,captured.indexOf('@compute'));
  const h=await loadRayTransport('glass'),range=h.builder.functionRange;
  base=base.replace(range(base,'boxCount').text,'fn boxCount()->i32{return 0;}')
    .replace(range(base,'sunInCameraFrame').text,'fn sunInCameraFrame(d:vec3f)->f32{return 0.0;}');
  const ray=createHistoricalRadiometricV2Provider(h.ray);
  const params={maxSpheres:32,worldGeometry:true,orbitalGeometry:true,primaryWater:true,cloudTransport:false};
  const graph=h.manifest.buildGlassTransportWGSL(ray,params),compose=graph.files['glass-compose.wgsl'];
  const struct=(source,name)=>{const match=source.match(new RegExp('struct '+name+' \\{[^]*?\\n\\}'));
    assert.ok(match,name);return match[0]+';';};
  const types=struct(ray.createRayHeaderWGSL(32),'Hit')+
    ['GlassStageLeg','GlassStagePixel','GlassContinuationLeaf','GlassContinuationParent','GlassContinuationPixel']
      .map(name=>struct(compose,name)).join('\n');
  const solar=range(graph.files['glass-solar-lighting.wgsl'],'continuationSolarLight').text;
  const finite=range(compose,'addPathAtmosphere').text;
  const stored=range(compose,'continuationComposeStoredLeg').text;
  const water=ray.createRayWaterWGSL();
  const attenuation=range(water,'waterAttenuation').text;
  const membership=['waterEnabled','waterOrigin','waterEast','waterUp','waterSouth','waterLocal','waterContains']
    .map(name=>range(water,name).text).join('\n');
  const dependencies=`
const WATER_SEC_SKY=2u;
const WATER_SEC_OPAQUE=1u;
var<private> waterSurface:array<f32,32>;
var<private> glassStageRecords:array<GlassContinuationPixel,1>;
fn glassSolarShade(ro:vec3f,rd:vec3f,hit:Hit,full:f32,shaded:f32,prior:vec3f)->vec3f{return vec3f(-999.0);}
fn attenuatePrimaryWater(ro:vec3f,hit:Hit,color:vec3f)->vec3f{return vec3f(-999.0);}
fn waterWaveSample(xz:vec2f)->vec3f{return vec3f(0.0);}
`;
  const original=base+types+dependencies+membership+'\n'+attenuation+'\n'+solar+'\n'+finite+'\n'+stored;
  const corrected=useSecondaryPathAtmosphere(useSecondarySkyOrigins(original,range),range);
  const entry=`
@compute @workgroup_size(1) fn wetMain(){
 waterSurface[24]=0.2;waterSurface[25]=0.06;waterSurface[26]=0.02;
 waterSurface[0]=1.0;waterSurface[1]=1.0;waterSurface[4]=50000.0;
 waterSurface[9]=6371000.0;waterSurface[12]=1.0;waterSurface[17]=1.0;waterSurface[22]=1.0;
 waterSurface[3]=u.atmosphereColor.z;
 let ro=u.origin.xyz;let rd=normalize(vec3f(.2,1.0,0.0));
 glassStageRecords[0].base.legs[0].ro=ro;
 glassStageRecords[0].base.legs[0].rd=rd;
 glassStageRecords[0].base.legs[0].reflectPolicy=1.0;
 glassStageRecords[0].base.legs[0].applyAtm=u.flags.z;
 glassStageRecords[0].parents[0].waterMode=1.0;
 glassStageRecords[0].parents[0].resolved.t=u.flags.x;
 glassStageRecords[0].parents[0].resolved.isWater=1.0;
 glassStageRecords[0].parents[0].pathDist=u.origin.w;
 glassStageRecords[0].parents[0].rayCount=2.0;
 glassStageRecords[0].parents[0].fresnel=0.27;
 glassStageRecords[0].parents[0].exiting=u.flags.y;
 for(var i=0u;i<4u;i++){
   var leaf:GlassContinuationLeaf;
   leaf.ro=ro+vec3f(0.0,u.atmosphereColor.y,0.0);leaf.rd=rd;leaf.status=u.camera.w;leaf.waterPath=u.flags.w;
   leaf.weight=select(0.65,0.35,i%2u==1u);
   leaf.color=continuationSolarLight(leaf,true);
   glassStageRecords[0].parents[0].leaves[i]=leaf;
 }
 result[0]=vec4f(continuationComposeStoredLeg(0u,0u),1.0);
 result[1]=vec4f(getSkyColor(rd),1.0);
}
`;
  // Independent reference relocates the camera through its uploaded uniform;
  // it uses unmodified canonical sky, attenuation and full wet stored compose.
  const sources={original:original+entry,corrected:corrected+entry,reference:original+entry};
  const cases=[
    {name:'escaped-sky-from-orbit-camera',camera:200000,origin:2,waterPath:0,changed:true},
    {name:'escaped-sky-after-two-meters',camera:200000,origin:2,waterPath:2,changed:true},
    {name:'escaped-sky-after-twenty-meters',camera:200000,origin:2,waterPath:20,changed:true},
    {name:'exiting-primary-water',camera:200000,origin:2,waterPath:2,t:3,exiting:1,changed:true},
    {name:'air-leg-before-water',camera:200000,origin:2,waterPath:2,t:10000,path:10000,apply:1,changed:true},
    {name:'same-origin-control',camera:2,origin:2,waterPath:2},
    {name:'no-atmosphere-control',camera:200000,origin:2,waterPath:2,air:0},
    {name:'unsupported-terminal-control',camera:200000,origin:2,waterPath:2,status:4},
    {name:'underwater-parent-no-air',camera:200000,origin:2,leafOffset:100,waterLevel:100,
      waterPath:2,t:100,path:100,apply:1,exiting:1,changed:true,referenceApply:0},
    {name:'underwater-air-off-control',camera:200000,origin:2,leafOffset:100,waterLevel:100,
      waterPath:2,t:100,path:100,apply:1,exiting:1,air:0},
  ];
  const frames=c=>{
    const actual=new Float32Array([1,.00465,c.air??1,1,1,c.leafOffset??0,c.waterLevel??0,0,0,1,0,36,
      0,6371000+c.camera,0,c.status??2,c.t??1,c.exiting??0,c.apply??0,c.waterPath,
      0,6371000+c.origin,0,c.path??1]);
    const reference=actual.slice();reference.set(actual.slice(20,23),12);
    reference[13]+=c.leafOffset??0;reference[18]=c.referenceApply??reference[18];
    return {actual,reference};
  };
  return {sources,cases,frames,canonical:{solar,finite,stored,attenuation,membership},params};
}
