import {createWaterTriangleNearestSource} from './water-triangle-nearest.mjs';
import {triangleLaunchIntervalSource} from '../../engine/water/triangle-launch-interval.mjs';
import {extractUniqueFunction,extractUniqueStruct} from '../../engine/water/wgsl-function-source.mjs';

import {nearestWavefrontRecords} from '../../engine/water/nearest-wavefront-contract.mjs';
import {createCascadeReflectionAdmissionQuerySource} from './water-cascade-reflection-admission.mjs';

const canonicalNearest=createWaterTriangleNearestSource();
const admissionRecord=extractUniqueStruct(createCascadeReflectionAdmissionQuerySource(),'CascadeReflectionAdmission');
const triangleVisibilityVertex=extractUniqueStruct(canonicalNearest,'TriangleVisibilityVertex');
const triangleVisibilityFinite=extractUniqueFunction(canonicalNearest,'triangleVisibilityFinite');
const waterTriangleNearest=extractUniqueStruct(canonicalNearest,'WaterTriangleNearest');
const waterTriangleNearestCandidate=extractUniqueFunction(canonicalNearest,'waterTriangleNearestCandidate');

const candidateMath=triangleVisibilityVertex+'\n'+triangleVisibilityFinite+'\n'
  +triangleLaunchIntervalSource+waterTriangleNearest+'\n'+waterTriangleNearestCandidate+'\n';

const WAVEFRONT_SENTINEL=0xffffffff;

/** Precise per-link candidate stage. No recursive shade or admission result. */
export const wavefrontCandidateSource=candidateMath+nearestWavefrontRecords+/* wgsl */`
@group(0) @binding(0) var<storage,read> triangleVertices:array<TriangleVisibilityVertex>;
@group(0) @binding(1) var<storage,read> triangleIndices:array<u32>;
@group(0) @binding(2) var<storage,read> queries:array<WavefrontQuery>;
@group(0) @binding(3) var<storage,read_write> queue:WavefrontQueue;
@group(0) @binding(4) var<storage,read_write> candidateHits:array<WavefrontHit>;
@group(0) @binding(5) var<uniform> expected:vec4u;
@group(0) @binding(6) var<uniform> limits:vec4u;
@compute @workgroup_size(64) fn wavefrontCandidateMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;
  if(i>=arrayLength(&candidateHits)){return;}
  var out:WavefrontHit;
  out.ids=vec4u(expected.xy,i+1u,0u);
  candidateHits[i]=out;
  let queued=atomicLoad(&queue.count);
  let cap=min(queue.capacity,limits.x);
  if(i>=min(queued,cap)){return;}
  if(any(expected.xy==vec2u(0u))||queue.owner!=expected.x||queue.serial!=expected.y
    ||queue.capacity==0u||queue.capacity!=limits.x||limits.x==0u||limits.y==0u||limits.z!=256u||limits.w!=2048u
    ||arrayLength(&queue.records)<queue.capacity
    ||arrayLength(&candidateHits)<limits.x
    ||arrayLength(&queries)<limits.y
    ||arrayLength(&triangleIndices)<3u){return;}
  let link=queue.records[i];
  if(link.query>=arrayLength(&queries)||link.query>=limits.y||link.serial!=expected.y){return;}
  let q=queries[link.query];
  if(any(q.ids.xy!=expected.xy)||q.ids.z!=link.query+1u||!wavefrontCollectedContextValid(q)
    ||q.spec.y!=1u||q.spec.z==0u||q.spec.z>limits.z||q.spec.w==0u||q.spec.w>limits.w
    ||q.links.w!=0u||q.originLo.w!=0.0||q.originHi.w!=0.0
    ||!all(abs(q.direction.xyz)<=vec3f(1.0))||abs(dot(q.direction.xyz,q.direction.xyz)-1.0)>1e-4
    ||!(q.direction.w>0.0)||q.direction.w>1e6
    ||!triangleVisibilityFinite(q.originLo)||!triangleVisibilityFinite(q.originHi)
    ||!triangleVisibilityFinite(q.direction)
    ||any(q.originLo.xyz>q.originHi.xyz)||link.visits==0u||link.tested==0u
    ||link.visits>q.counts.x||link.tested>q.counts.y){return;}
  let triangleCount=arrayLength(&triangleIndices)/3u;
  if(link.triangle>=triangleCount){return;}
  let at=link.triangle*3u;
  let ids=vec3u(triangleIndices[at],triangleIndices[at+1u],triangleIndices[at+2u]);
  if(any(ids>=vec3u(arrayLength(&triangleVertices)))){return;}
  var points:array<vec3f,3>;
  for(var corner=0u;corner<3u;corner++){
    let vertex=triangleVertices[ids[corner]];
    if(vertex.position.w!=1.0||!triangleVisibilityFinite(vertex.position)
      ||!triangleVisibilityFinite(vertex.normalJac)){return;}
    points[corner]=vertex.position.xyz;
  }
  let origin=TriangleIntervalVector(
    OccupiedClipInterval(q.originLo.x,q.originHi.x,1u),
    OccupiedClipInterval(q.originLo.y,q.originHi.y,1u),
    OccupiedClipInterval(q.originLo.z,q.originHi.z,1u));
  if(!triangleIVValid(origin)){return;}
  var hit=waterTriangleNearestCandidate(origin,q.direction.xyz,points[0],points[1],points[2],q.direction.w);
  hit.triangle=link.triangle;hit.visits=link.visits;hit.tested=link.tested;
  out.hit=hit;
  out.ids=vec4u(expected.xy,i+1u,0x80000000u|hit.state);
  candidateHits[i]=out;
}
`;

/** Per-query nearest resolve. Exceptional paths mark exact legacy fallback. */
export const wavefrontResolveSource=waterTriangleNearest+'\n'+nearestWavefrontRecords+admissionRecord+/* wgsl */`
@group(0) @binding(0) var<storage,read> queries:array<WavefrontQuery>;
@group(0) @binding(1) var<storage,read_write> queue:WavefrontQueue;
@group(0) @binding(2) var<storage,read> candidateHits:array<WavefrontHit>;
@group(0) @binding(3) var<storage,read_write> waveHits:array<WavefrontHit>;
@group(0) @binding(4) var<storage,read_write> admissions:array<CascadeReflectionAdmission>;
@group(0) @binding(5) var<uniform> expected:vec4u;
@group(0) @binding(6) var<uniform> limits:vec4u;
fn wavefrontResolveFallback(i:u32){
  var hit:WavefrontHit;
  hit.ids=vec4u(expected.xy,i+1u,0u);
  waveHits[i]=hit;
  admissions[i].result=vec4u(expected.xy,i+1u,0x80000000u);
  atomicAdd(&queue.fallbacks,1u);
}
fn wavefrontResolveUnknown(i:u32,visits:u32,tested:u32){
  var hit:WavefrontHit;
  hit.ids=vec4u(expected.xy,i+1u,0u);hit.hit.visits=visits;hit.hit.tested=tested;
  waveHits[i]=hit;
  admissions[i].result=vec4u(expected.xy,i+1u,0u);
}
@compute @workgroup_size(64) fn wavefrontResolveMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;
  if(i>=arrayLength(&waveHits)||i>=arrayLength(&admissions)||i>=arrayLength(&queries)){return;}
  var initial:WavefrontHit;
  initial.ids=vec4u(expected.xy,i+1u,0u);
  waveHits[i]=initial;
  admissions[i].result=vec4u(expected.xy,i+1u,0u);
  let q=queries[i];
  if(any(q.ids.xyz!=vec3u(expected.xy,i+1u))){wavefrontResolveFallback(i);return;}
  if(q.ids.w==0u){return;}
  if(any(expected.xy==vec2u(0u))||queue.owner!=expected.x||queue.serial!=expected.y
    ||queue.capacity==0u||queue.capacity!=limits.x||limits.x==0u||limits.y==0u||limits.z!=256u||limits.w!=2048u
    ||arrayLength(&queue.records)<queue.capacity
    ||arrayLength(&candidateHits)<limits.x
    ||arrayLength(&queries)<limits.y
    ||i>=limits.y
    ||any(q.ids.xy!=expected.xy)||q.ids.z!=i+1u
    ||!wavefrontCollectedContextValid(q)
    ||q.spec.y!=1u||q.spec.z==0u||q.spec.z>limits.z||q.spec.w==0u||q.spec.w>limits.w
    ||q.links.w!=0u
    ||q.counts.x>q.spec.z||q.counts.y>q.spec.w
    ||q.links.z>limits.w||q.links.z>q.counts.y){
    wavefrontResolveFallback(i);return;
  }
  let count=q.links.z;
  let published=min(atomicLoad(&queue.count),queue.capacity);
  if(count==0u){
    if(q.links.x!=${WAVEFRONT_SENTINEL}u||q.links.y!=${WAVEFRONT_SENTINEL}u){
      wavefrontResolveFallback(i);return;
    }
    if(q.ids.w==4u){wavefrontResolveUnknown(i,q.counts.x,q.counts.y);return;}
    var clearHit:WavefrontHit;
    clearHit.ids=vec4u(expected.xy,i+1u,1u);
    clearHit.hit.visits=q.counts.x;clearHit.hit.tested=q.counts.y;clearHit.hit.state=1u;
    waveHits[i]=clearHit;
    admissions[i].result=vec4u(expected.xy,i+1u,1u);
    return;
  }
  if(q.links.x>=published||q.links.y>=published
    ||q.links.x==${WAVEFRONT_SENTINEL}u||q.links.y==${WAVEFRONT_SENTINEL}u){
    wavefrontResolveFallback(i);return;
  }
  var found=false;var best:WaterTriangleNearest;
  var at=q.links.x;var seen=0u;var previousVisits=0u;var previousTested=0u;
  for(var step=0u;step<=2048u;step++){
    if(seen==count){
      if(at!=${WAVEFRONT_SENTINEL}u){wavefrontResolveFallback(i);return;}
      break;
    }
    if(step>=2048u||at==${WAVEFRONT_SENTINEL}u||at>=published||at>=limits.x){
      wavefrontResolveFallback(i);return;
    }
    let link=queue.records[at];
    let candidate=candidateHits[at];
    if(link.query!=i||link.serial!=expected.y
      ||any(candidate.ids.xyz!=vec3u(expected.xy,at+1u))){
      wavefrontResolveFallback(i);return;
    }
    let state=candidate.ids.w&0x7fffffffu;
    if((candidate.ids.w&0x80000000u)==0u||state!=candidate.hit.state
      ||candidate.hit.triangle!=link.triangle||candidate.hit.visits!=link.visits||candidate.hit.tested!=link.tested
      ||link.visits==0u||link.visits<previousVisits||link.visits>q.counts.x
      ||link.tested<=previousTested||link.tested>q.counts.y){wavefrontResolveFallback(i);return;}
    previousVisits=link.visits;previousTested=link.tested;
    if(state==0u){wavefrontResolveUnknown(i,link.visits,link.tested);return;}
    if(state==1u){
      // Proven CLEAR for this triangle: skip.
    }else if(state==2u){
      var hit=candidate.hit;
      if(found){
        if(hit.distance.y<best.distance.x){best=hit;}
        else if(!(best.distance.y<hit.distance.x)){wavefrontResolveUnknown(i,link.visits,link.tested);return;}
      }else{best=hit;found=true;}
    }else{wavefrontResolveFallback(i);return;}
    seen+=1u;
    if(seen==count){
      if(at!=q.links.y||link.next!=${WAVEFRONT_SENTINEL}u){wavefrontResolveFallback(i);return;}
      at=link.next;
    }else{
      if(link.next==${WAVEFRONT_SENTINEL}u||link.next>=published||link.next>=limits.x){
        wavefrontResolveFallback(i);return;
      }
      at=link.next;
    }
  }
  if(seen!=count){wavefrontResolveFallback(i);return;}
  // An exhausted prefix cannot prove HIT/CLEAR, even if it contains a hit.
  if(q.ids.w==4u){wavefrontResolveUnknown(i,q.counts.x,q.counts.y);return;}
  var result:WavefrontHit;
  if(found){
    best.visits=q.counts.x;best.tested=q.counts.y;
    result.hit=best;result.ids=vec4u(expected.xy,i+1u,best.state);
  }else{
    result.hit.visits=q.counts.x;result.hit.tested=q.counts.y;result.hit.state=1u;
    result.ids=vec4u(expected.xy,i+1u,1u);
  }
  waveHits[i]=result;
  admissions[i].result=vec4u(expected.xy,i+1u,result.ids.w);
}
`;
