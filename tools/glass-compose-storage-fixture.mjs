import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';

export async function buildGlassComposeStorageFixture() {
  const {builder, source, result} = await loadRayTransport('glass');
  const names = ['Hit', 'GlassStageLeg', 'GlassStagePixel', 'GlassContinuationLeaf',
    'GlassContinuationParent', 'GlassContinuationPixel'];
  const structs = names.map(name => builder.declaration(name,
    name === 'Hit' ? builder.structFields(source, name) : result.manifest.layouts[name].members)).join('\n');
  const functions = ['continuationComposeLeg','continuationCompose','continuationComposeStoredLeg',
    'continuationComposeStored'].map(name => builder.functionRange(result.helpersWGSL, name).text).join('\n');
  return {count:256, shader: structs + `
@group(0) @binding(0) var<storage,read_write> glassStageRecords:array<GlassContinuationPixel>;
@group(0) @binding(1) var<storage,read_write> output:array<vec4f>;
fn waterAttenuation(d:f32)->vec3f{return exp(-max(d,0.0)*vec3f(.01,.02,.03));}
fn attenuatePrimaryWater(ro:vec3f,hit:Hit,col:vec3f)->vec3f{
 return col*vec3f(.9,.8,.7)+abs(ro)*.001+vec3f(max(hit.t,0.0)*.0001);
}
fn addPathAtmosphere(col:vec3f,rd:vec3f,d:f32)->vec3f{
 if(d<50.0){return col;} return col*.75+abs(rd)*.02+vec3f(d*.0001);
}
${functions}
@compute @workgroup_size(8) fn initialize(@builtin(global_invocation_id) gid:vec3u){
 let i=gid.x;if(i>=256u){return;}
 let nan=bitcast<f32>(0x7fc01234u);
 var record:GlassContinuationPixel;
 record.base.legCount=f32(i%3u+1u);
 record.base.applyGlow=f32(i%2u);record.base.glow=vec3f(.13,.27,.41);
 record.base.glint=vec3f(.01,.02,.03);record.base.behindDist=f32(i+100u);
 for(var l=0u;l<3u;l++){
  record.base.legs[l].weight=nan;record.base.legs[l].scale=nan;
  for(var j=0u;j<4u;j++){
   record.parents[l].leaves[j].color=vec3f(nan);record.parents[l].leaves[j].weight=nan;
  }
  if(l>=u32(record.base.legCount)){continue;}
  record.base.legs[l].weight=.2+f32(l)*.1;record.base.legs[l].scale=.8;
  record.base.legs[l].ro=vec3f(f32(i),f32(l),3);
  record.base.legs[l].rd=normalize(vec3f(f32(l)+1,2,3));
  record.base.legs[l].reflectPolicy=f32((i+l)%2u);
  record.base.legs[l].applyAtm=f32((i/2u+l)%2u);
  record.parents[l].waterMode=f32((i/3u+l)%2u);
  record.parents[l].exiting=f32((i/5u+l)%2u);
  record.parents[l].fresnel=.17;record.parents[l].rayCount=f32((i+l)%2u+1u);
  record.parents[l].skipAtm=f32((i/7u+l)%2u);
  record.parents[l].pathDist=f32((i+l)%4u)*49.5;
  record.parents[l].resolved.t=select(-1.,f32(i+l+1u),(i+l)%3u!=0u);
  record.parents[l].resolved.isGravityBody=f32((i/11u+l)%2u);
  let count=select(1u,u32(record.parents[l].rayCount)*2u,record.parents[l].waterMode>.5);
  for(var j=0u;j<count;j++){
   record.parents[l].leaves[j].weight=.6+f32(j)*.05;
   record.parents[l].leaves[j].color=vec3f(.1+f32(l)*.3,.4+f32(j)*.07,.9+f32(i)*.001);
  }
 }
 glassStageRecords[i]=record;
}
@compute @workgroup_size(8) fn compare(@builtin(global_invocation_id) gid:vec3u){
 let i=gid.x;if(i>=256u){return;}
 output[i*3u]=continuationCompose(glassStageRecords[i]);
 output[i*3u+1u]=continuationComposeStored(i);
 var omitted=glassStageRecords[i];omitted.base.legs[0].weight=0.;
 output[i*3u+2u]=continuationCompose(omitted);
}
`};
}
if (process.argv[1]?.replace(/\\/g,'/').endsWith('/glass-compose-storage-fixture.mjs')) {
  process.stdout.write(JSON.stringify(await buildGlassComposeStorageFixture()));
}
