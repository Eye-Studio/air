import {orbitalGlassContinuationWGSL} from './orbital-glass-continuation.mjs';

// Single-owner records, intended for bounded tiles, not a full-screen allocation.
// Caller schedules storage publication/barriers and traces emitted AIR packets
// against the full scene (including opposite panes). No atomics or lighting here.
export const orbitalGlassWorklistWGSL=orbitalGlassContinuationWGSL+`
const ORBITAL_GLASS_PACKET_AIR: u32 = 0u;
const ORBITAL_GLASS_PACKET_OPAQUE: u32 = 1u;
// NO_PENDING is local to the internal chain, not completion of emitted AIR work.
const ORBITAL_GLASS_QUEUE_NO_PENDING: u32 = 0u;
const ORBITAL_GLASS_QUEUE_INTERNAL: u32 = 1u;
const ORBITAL_GLASS_QUEUE_UNRESOLVED: u32 = 2u;

struct OrbitalGlassPacket {
  origin: vec3f,
  kind: u32,
  direction: vec3f,
  opaqueTag: u32,
  flux: vec3f,
  parameter: f32,
  geometricPath: f32,
  opticalPath: f32,
}

// Storage stride352:96-byte header + four64-byte packets. All paths are metres.
struct OrbitalGlassQueue {
  origin: vec3f,
  error: f32,
  direction: vec3f,
  feature: u32,
  pendingFlux: vec3f,
  pendingMedium: u32,
  absorbedFlux: vec3f,
  state: u32,
  deliveredFlux: vec3f,
  count: u32,
  geometricPath: f32,
  opticalPath: f32,
  events: u32,
  reserved: u32,
  packets: array<OrbitalGlassPacket,4>,
}

struct OrbitalGlassBatch {
  count: u32,
  packets: array<OrbitalGlassPacket,4>,
}

fn orbitalGlassQueuePacket(origin: vec3f, direction: vec3f, flux: vec3f,
    kind: u32, opaqueTag: u32, parameter: f32,
    geometricPath: f32, opticalPath: f32) -> OrbitalGlassPacket {
  var p: OrbitalGlassPacket;
  p.origin=origin; p.direction=direction; p.flux=flux; p.kind=kind;
  p.opaqueTag=opaqueTag; p.parameter=parameter;
  p.geometricPath=geometricPath; p.opticalPath=opticalPath;
  return p;
}

fn orbitalGlassQueueSeed(firstPoint: vec3f, direction: vec3f, firstFeature: u32,
    major: f32, inner: f32, thickness: f32, firstError: f32,
    airIor: f32, glassIor: f32, incoming: vec3f, absorption: vec3f,
    geometricPrefix: f32, opticalPrefix: f32) -> OrbitalGlassQueue {
  var q: OrbitalGlassQueue;
  q.origin=firstPoint; q.direction=direction; q.feature=firstFeature;
  q.error=firstError; q.pendingFlux=incoming; q.state=ORBITAL_GLASS_QUEUE_UNRESOLVED;
  q.geometricPath=geometricPrefix; q.opticalPath=opticalPrefix;
  if (!(all(incoming>=vec3f(0.0)) && all(incoming<=vec3f(1.0))
      && all(absorption>=vec3f(0.0)) && all(absorption<=vec3f(1000000.0))
      && geometricPrefix>=0.0 && geometricPrefix<=1.0e12
      && opticalPrefix>=0.0 && opticalPrefix<=1.0e12)) {return q;}
  let pane=orbitalGlassPane(firstPoint,direction,firstFeature,major,inner,thickness,firstError,airIor,glassIor);
  if (pane.status==0u) {return q;}
  let surviving=exp(-absorption*pane.glassDistance);
  let reflection=incoming*pane.reflectedFlux;
  let transmission=incoming*pane.transmittedFlux*surviving;
  if (any(reflection>vec3f(0.0))) {
    q.packets[q.count]=orbitalGlassQueuePacket(firstPoint,pane.reflected,reflection,
      ORBITAL_GLASS_PACKET_AIR,0u,0.0,geometricPrefix,opticalPrefix);
    q.count++;
  }
  q.geometricPath+=pane.glassDistance;
  q.opticalPath+=glassIor*pane.glassDistance;
  if (any(transmission>vec3f(0.0))) {
    q.packets[q.count]=orbitalGlassQueuePacket(pane.exitPoint,pane.transmitted,transmission,
      ORBITAL_GLASS_PACKET_AIR,0u,0.0,q.geometricPath,q.opticalPath);
    q.count++;
  }
  q.absorbedFlux=incoming*(1.0-pane.reflectedFlux)*(vec3f(1.0)-surviving);
  q.origin=pane.exitPoint; q.direction=pane.pendingDirection;
  q.pendingFlux=incoming*pane.pendingFlux*surviving;
  q.pendingMedium=pane.pendingMedium; q.error=pane.error;
  q.feature=select(firstFeature,pane.exitFeature,pane.exitFeature!=0u);
  if (!any(q.pendingFlux>vec3f(0.0))) {q.state=ORBITAL_GLASS_QUEUE_NO_PENDING;}
  else if (pane.status==1u && pane.pendingMedium==1u) {q.state=ORBITAL_GLASS_QUEUE_INTERNAL;}
  return q;
}

// Returns true only after an event was committed. Full output or unresolved
// geometry leaves the original pending packet intact. Caller owns step budget.
fn orbitalGlassQueueAdvance(queue: ptr<function,OrbitalGlassQueue>,
    major: f32, inner: f32, thickness: f32, glassIor: f32, airIor: f32,
    absorption: vec3f, opaqueT: f32, opaqueError: f32, opaqueTag: u32) -> bool {
  if ((*queue).state!=ORBITAL_GLASS_QUEUE_INTERNAL || (*queue).count>=4u) {return false;}
  if ((*queue).pendingMedium!=1u) {(*queue).state=ORBITAL_GLASS_QUEUE_UNRESOLVED; return false;}
  let originalOrigin=(*queue).origin;
  let originalDirection=(*queue).direction;
  let event=orbitalGlassInternalEvent(originalOrigin,originalDirection,(*queue).feature,
    major,inner,thickness,(*queue).error,(*queue).pendingFlux,glassIor,airIor,
    absorption,opaqueT,opaqueError);
  if (event.status!=1u && event.status!=3u) {
    (*queue).state=ORBITAL_GLASS_QUEUE_UNRESOLVED;
    return false;
  }
  (*queue).events++;
  (*queue).absorbedFlux+=event.absorbedFlux;
  (*queue).geometricPath+=event.glassDistance;
  (*queue).opticalPath+=event.opticalDistance;
  var packet: OrbitalGlassPacket;
  var emit=false;
  if (event.status==3u) {
    packet=orbitalGlassQueuePacket(originalOrigin,originalDirection,event.opaqueFlux,
      ORBITAL_GLASS_PACKET_OPAQUE,opaqueTag,opaqueT,(*queue).geometricPath,(*queue).opticalPath);
    emit=any(event.opaqueFlux>vec3f(0.0));
  } else {
    packet=orbitalGlassQueuePacket(event.point,event.outgoing,event.outgoingFlux,
      ORBITAL_GLASS_PACKET_AIR,0u,0.0,(*queue).geometricPath,(*queue).opticalPath);
    emit=any(event.outgoingFlux>vec3f(0.0));
  }
  if (emit) {(*queue).packets[(*queue).count]=packet; (*queue).count++;}
  (*queue).origin=event.point; (*queue).direction=event.pendingDirection;
  (*queue).pendingFlux=event.pendingFlux; (*queue).feature=event.feature;
  (*queue).pendingMedium=event.pendingMedium; (*queue).error=event.error;
  (*queue).state=select(ORBITAL_GLASS_QUEUE_NO_PENDING,ORBITAL_GLASS_QUEUE_INTERNAL,
    any(event.pendingFlux>vec3f(0.0)));
  return true;
}

// Transfer ownership once. Delivered flux is an accounting receipt, NOT shaded
// RGB: the downstream scene/light consumer still owns every packet in the batch.
fn orbitalGlassQueueDrain(queue: ptr<function,OrbitalGlassQueue>) -> OrbitalGlassBatch {
  var batch: OrbitalGlassBatch;
  if ((*queue).count>4u) {(*queue).state=ORBITAL_GLASS_QUEUE_UNRESOLVED; return batch;}
  batch.count=(*queue).count;
  for (var i=0u;i<batch.count;i++) {
    batch.packets[i]=(*queue).packets[i];
    (*queue).deliveredFlux+=batch.packets[i].flux;
  }
  (*queue).count=0u;
  return batch;
}
`;

export const ORBITAL_GLASS_QUEUE_ABI=Object.freeze({stride:352,alignment:16,headerBytes:96,
  packetStride:64,packetCapacity:4,batchStride:272,ownership:'single-owner-tile-record'});
