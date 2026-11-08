
struct PointWorldProbe { point:vec4f, direction:vec4f, index:vec4u }
@group(1) @binding(10) var<uniform> pointWorldProbe:PointWorldProbe;
@group(1) @binding(11) var<storage,read_write> pointWorldResults:array<vec4f>;
@compute @workgroup_size(1) fn pointWorldAtmosphereMain(){
 let i=pointWorldProbe.index.x*2u;
 if(i+1u>=arrayLength(&pointWorldResults)){return;}
 let rd=normalize(pointWorldProbe.direction.xyz);
 pointWorldResults[i]=integrateAtmosphereSegmentAt(pointWorldProbe.point.xyz,rd,-1.0,true);
 pointWorldResults[i+1u]=integrateAtmosphere(rd,-1.0);
}