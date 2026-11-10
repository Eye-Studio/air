import assert from 'node:assert/strict';
import {restoreBeforeSkyQueryHost} from './sky-query-host-revision.mjs';
const plumeAfter='()=>window.EngineRocketPlume.create(device,{metricDepth:true,allowMultipleViewsPerEncoder:true,litSmoke:true})';
const plumeBefore='()=>window.EngineRocketPlume.create(device,{metricDepth:true,allowMultipleViewsPerEncoder:true})';
export function restoreLegacyPlumeHost(source){
 source=restoreBeforeSkyQueryHost(source);
 source=source.toString().replaceAll('\r\n','\n');
 for(const added of ['    localShadowQueries = false,\n','      localShadowQueries,\n']){
  if(source.includes(added)){assert.equal(source.split(added).length,2);source=source.replace(added,'');}
 }
 if(!source.includes('litSmoke'))return source;
 assert.equal(source.split(plumeAfter).length,2,'Unreviewed lit plume host seam');
 return source.replace(plumeAfter,plumeBefore);
}
const packet=`        if let Some(rocket) = rocket {
            super::rocket_lights::append(&mut scene_gpu, &rocket.plume_lights,
                camera_pos.sub(scene.body_center_world())).map_err(|error| {
                    log::error!("Rocket light packet: {error}");wgpu::SurfaceError::Other
                })?;
        }
`;
const callAfter='NativeRigid::prepare_plume(pose,camera,scene,frame,&self.frame_state)',callBefore='NativeRigid::prepare_plume(pose,camera,scene,frame)';
export function restoreLegacyRocketRenderer(source){
 if(!source.includes('rocket_lights::append')&&!source.includes(callAfter))return source;
 assert.equal(source.split(packet).length,2,'Unreviewed native rocket emitter seam');
 assert.equal(source.split(callAfter).length,2,'Unreviewed native smoke view seam');
 return source.replace(packet,'').replace(callAfter,callBefore);
}
const detail='        onStage?.setDetail?.(`Pro Render · ${passId} · shader/pipeline`);\n';
export function restoreCompilerDetailHost(source){
 source=restoreBeforeSkyQueryHost(source);
 const capability=`    const { localShadowQueries = false } = options;
    if(typeof localShadowQueries!=='boolean'||localShadowQueries&&primaryWater)
      throw TypeError('Local shadow queries require an explicit dry Direct capability');
    if(localShadowQueries&&typeof window.EngineDirectShadowQueryBuilder?.getStageCatalog!=='function')
      throw Error('Shared local shadow query builder required');
    const directStages=localShadowQueries?window.EngineDirectShadowQueryBuilder.getStageCatalog():DIRECT_TRANSPORT_STAGES;
`;
 if(source.includes(capability)){
  assert.equal(source.split(capability).length,2);source=source.replace(capability,'');
  for(const [after,before]of [
   ["direct: { stages: directStages, build:","direct: { stages: DIRECT_TRANSPORT_STAGES, build:"],
   ["      let graph = transports[id].build(","      const graph = transports[id].build("],
   ["      if(id==='direct'&&localShadowQueries)graph=window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(graph);\n",''],
   ["stages: localShadowQueries?window.EngineDirectShadowQueryBuilder.executionStages(transportGraphs.direct):DIRECT_TRANSPORT_STAGES, label: 'direct',","stages: DIRECT_TRANSPORT_STAGES, label: 'direct',"],
  ]){assert.equal(source.split(after).length,2);source=source.replace(after,before);}
 }
 if(!source.includes('onStage?.setDetail'))return source;
 assert.equal(source.split(detail).length,2,'Unreviewed boot compiler-detail seam');
 return source.replace(detail,'');
}

export function restoreLegacyShadowQueryAssembler(source){
 source=restoreBeforeSkyQueryHost(source);
 const flag=`const localShadowQueryExport=process.env.AIR_LOCAL_SHADOW_QUERIES;
if(localShadowQueryExport!==undefined&&!['0','1'].includes(localShadowQueryExport))throw Error('Strict AIR_LOCAL_SHADOW_QUERIES flag required');
if(localShadowQueryExport==='1'&&process.argv[2]!=='--out-dir'&&!process.argv[2]?.startsWith('--out-dir='))
  throw Error('Shadow query export requires isolated --out-dir');
`;
 if(!source.includes('localShadowQueryExport'))return source;
 const contract=`    stages: params => params.localShadowQueries ? ctx.window.EngineDirectShadowQueryBuilder.getStageCatalog() : manifest.DIRECT_TRANSPORT_STAGES,
    build: (params = DEFAULT_PARAMS) => {
      const graph=manifest.buildDirectTransportWGSL(ray, { ...params });
      return params.localShadowQueries?ctx.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(graph):graph;
    },`;
 for(const [after,before]of [
  [flag,''],["  'shaders/webgpu/ray-direct-shadow-query-builder.js',\n",''],
  ["import { dirname, join, resolve } from 'node:path';","import { dirname, join } from 'node:path';"],
  ["const directoryKey=path=>process.platform==='win32'?resolve(path).toLowerCase():resolve(path);\nif(localShadowQueryExport==='1'&&directoryKey(outDir)===directoryKey(join(nativeDir,'shaders','generated')))\n  throw Error('Shadow query export cannot replace the ordinary generated bank');\n",''],
  [contract,"    stages: manifest.DIRECT_TRANSPORT_STAGES,\n    build: (params = DEFAULT_PARAMS) => manifest.buildDirectTransportWGSL(ray, { ...params }),"],
  ["    ...(localShadowQueryExport==='1'&&params.primaryWater===false?{localShadowQueries:true}:{}),\n",''],
  ['const SAFE_STAGE_FILE = /^(?:(direct|glass|specular|glossy)-(prepare|center|rays|expand|lighting|sky-lighting|solar-visibility|solar-lighting|compose)|direct-shadow-(prepare|body|character|reduce))\\.wgsl$/;',
   'const SAFE_STAGE_FILE = /^(direct|glass|specular|glossy)-(prepare|center|rays|expand|lighting|sky-lighting|solar-visibility|solar-lighting|compose)\\.wgsl$/;'],
 ]){assert.equal(source.split(after).length,2);source=source.replace(after,before);}
 return source;
}
