import {createRigidProSurfaceWGSL} from './rigid-pro-surface.mjs';
import {FOREST_GRASS_POLICY as P} from '../../engine/render/forest-grass-instances.mjs';

export const FOREST_GRASS_VERTEX_LAYOUTS=[
 {arrayStride:32,attributes:[{shaderLocation:0,offset:0,format:'float32x3'},
  {shaderLocation:1,offset:12,format:'float32x3'},{shaderLocation:2,offset:24,format:'float32x2'}]},
 {arrayStride:32,stepMode:'instance',attributes:[{shaderLocation:3,offset:0,format:'float32x4'},
  {shaderLocation:4,offset:16,format:'float32x4'}]},
];
export function createForestGrassBladeMesh(){
 // Two crossed triangular blades, two-sided rasterization: TWO triangles/tuft.
 return {vertices:new Float32Array([
  -1,0,0, 0,0,1, .0625,.5, 1,0,0, 0,0,1, .0625,.5, 0,1,0, 0,0,1, .0625,.5,
  0,0,-1, 1,0,0, .0625,.5, 0,0,1, 1,0,0, .0625,.5, 0,1,0, 1,0,0, .0625,.5,
 ]),indices:new Uint16Array([0,1,2,3,4,5])};
}
export function createForestGrassWGSL({staticSunShadows=true,cascadedSunShadows=false}={}){
 let code=createRigidProSurfaceWGSL({staticSunShadows,cascadedSunShadows});
 const replace=(from,to)=>{if(code.split(from).length!==2)throw Error('Grass rigid-Pro source contract changed');code=code.replace(from,to);};
 replace('@location(2) uv: vec2f, };','@location(2) uv: vec2f, @location(3) offsetHeight:vec4f, @location(4) shape:vec4f, };');
 replace('  let position=frame.model*vec4f(input.position,1.0);',`
  let center=vec4f(input.offsetHeight.xyz,1.0);
  let radius=${P.nearMeters}.0+${P.farMeters-P.nearMeters}.0*pow(1.0-input.shape.w,8.0);
  let fade=1.0-smoothstep(radius-${P.fadeMeters}.0,radius,length((frame.model*center).xyz-frame.camera.xyz));
  let previousFade=1.0-smoothstep(radius-${P.fadeMeters}.0,radius,length((frame.previousModel*center).xyz));
  let p=input.position;
  let rotated=vec2f(p.x*input.shape.y-p.z*input.shape.z,p.x*input.shape.z+p.z*input.shape.y)*input.shape.x;
  let offset=vec3f(rotated.x,p.y*input.offsetHeight.w*fade,rotated.y);
  let previousOffset=vec3f(rotated.x,p.y*input.offsetHeight.w*previousFade,rotated.y);
  let position=frame.model*vec4f(center.xyz+offset,1.0);`);
 replace('frame.previousModel*vec4f(input.position,1.0)','frame.previousModel*vec4f(center.xyz+previousOffset,1.0)');
 replace('(frame.normalModel*vec4f(input.normal,0.0)).xyz',
  '(frame.normalModel*vec4f(input.normal.x*input.shape.y-input.normal.z*input.shape.z,input.normal.y,input.normal.x*input.shape.z+input.normal.z*input.shape.y,0.0)).xyz');
 replace('@fragment fn fsMain(input:Surface)->ProOutput','@fragment fn fsMain(input:Surface,@builtin(front_facing) front:bool)->ProOutput');
 replace('let normal=normalize(input.normal);','let normal=normalize(input.normal)*select(-1.0,1.0,front);');
 return code;
}
