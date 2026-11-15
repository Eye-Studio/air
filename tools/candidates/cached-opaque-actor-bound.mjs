/** OFF candidate: same restricted opaque domain; cache invariant bound terms
 * per root and reuse the actor coordinate in the original distance query. */
export function withCachedOpaqueActorBound(source,selector){
  if(source.includes('qaActorConstants'))throw Error('Fresh cached-bound source required');
  const sample=selector.functionRange(source,'globalReliefTraceSample').text,root=selector.functionRange(source,'intersectGlobalReliefDistance').text;
  const anchor='    let d = u32(globalRelief[15]);\n    var distance = globalReliefPointTraceDistance(d, pos);';
  if(sample.split(anchor).length!==2||root.split('  let maxH = globalRelief[5];').length!==2)throw Error('Cached actor source drift');
  const distance=selector.functionRange(source,'globalReliefPointTraceDistance').text;
  const prefix='fn globalReliefPointTraceDistance(d: u32, pos: vec3f) -> f32 {\n  let broad = globalReliefPointDistanceAt(d, pos);\n  if (broad > 1.0) { return broad; }\n  let frame = globalReliefPointFrameAt(d);\n  let coordinate = pointHeightCoordinate(frame, pos);';
  if(!distance.startsWith(prefix))throw Error('Point distance source drift');
  const moved=distance.replace(prefix,'fn qaActorDistance(frame:PointHeightFrame,coordinate:vec2f)->f32{');
  const replacement=`    let d = u32(globalRelief[15]);
    var distance=globalReliefPointDistanceAt(d,pos);
    if(distance<=1.0){
      let qaFrame=globalReliefPointFrameAt(d);let qaCoord=pointHeightCoordinate(qaFrame,pos);
      let qaBound=qaActorBoundAt(pos,qaFrame,qaCoord);
      if(qaBound.x>0.0){
        let field=globalReliefField(pos);
        let clearance=qaFrame.projection.z+field-globalRelief[4]-8.0;
        if(field>0.05&&clearance>1.0){return vec4f(field,qaBound.x,min(qaBound.y,clearance),0.0);}
      }
      distance=qaActorDistance(qaFrame,qaCoord);
    }
`;
  return source.replace(sample,sample.replace(anchor,replacement))
    .replace(root,root.replace('  let maxH = globalRelief[5];','  qaInitActorBound();\n  let maxH = globalRelief[5];'))+`
var<private> qaActorConstants:vec3f;
fn qaInitActorBound(){
  qaActorConstants=vec3f(-1.0,0.0,0.0);
  if(globalRelief[0]!=3.0&&globalRelief[0]!=4.0){return;}
  let frame=globalReliefPointFrameAt(u32(globalRelief[15]));let R=uGravityBodyRadius();
  if(R<100000.0||R>8000000.0||any(abs(uCamPos())>vec3f(32768.0))
    ||any(abs(frame.anchor.xyz)>vec3f(32768.0))||any(frame.gradient.xy<vec2f(0.0))){return;}
  let last=vec2f(frame.east.w,frame.north.w)-vec2f(1.0);
  let span=max(frame.grid.xy,last-frame.grid.xy)/abs(frame.grid.zw);
  let cosine=cos(abs(atan2(frame.projection.x,frame.projection.y))+span.y)-0.00001;
  let radius=(R+globalRelief[4]-4.0)*0.9999;
  if(cosine<=0.000001||radius<=0.0){return;}
  let slope=length(frame.gradient.xy*abs(frame.grid.zw)/vec2f(radius*cosine,radius));
  qaActorConstants=vec3f(min(globalRelief[6],sqrt(1.0+slope*slope)*1.01+0.0001),cosine,radius);
}
fn qaActorBoundAt(pos:vec3f,frame:PointHeightFrame,coordinate:vec2f)->vec2f{
  if(!(qaActorConstants.x>0.0)||any(abs(pos)>vec3f(32768.0))){return vec2f(-1.0,0.0);}
  let last=vec2f(frame.east.w,frame.north.w)-vec2f(1.0);let inset=vec2f(frame.up.w+1.0);
  let edge=min(coordinate-inset,last-inset-coordinate);
  if(any(edge<=vec2f(0.0))){return vec2f(-1.0,0.0);}
  let angular=edge/abs(frame.grid.zw);
  let reach=qaActorConstants.z*min(sin(angular.y),qaActorConstants.y*sin(angular.x))-2.0;
  if(reach<=1.0){return vec2f(-1.0,0.0);}
  return vec2f(qaActorConstants.x,reach);
}
${moved}
`;
}
