import assert from 'node:assert/strict';
const plumeAfter='()=>window.EngineRocketPlume.create(device,{metricDepth:true,allowMultipleViewsPerEncoder:true,litSmoke:true})';
const plumeBefore='()=>window.EngineRocketPlume.create(device,{metricDepth:true,allowMultipleViewsPerEncoder:true})';
export function restoreLegacyPlumeHost(source){
 source=source.toString().replaceAll('\r\n','\n');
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
 if(!source.includes('onStage?.setDetail'))return source;
 assert.equal(source.split(detail).length,2,'Unreviewed boot compiler-detail seam');
 return source.replace(detail,'');
}
