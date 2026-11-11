const change=`      // The camera delta is exactly zero throughout the actor rectangle.
      // LocalTrace certifies a smaller rectangle wholly inside this support;
      // its existing reach limits the step before the camera moat can vary.
      let actorCoordinate = pointHeightCoordinate(actorFrame, pos);
      let actorLast = vec2f(actorFrame.east.w, actorFrame.north.w) - vec2f(1.0);
      if (all(actorCoordinate >= vec2f(0.0)) && all(actorCoordinate <= actorLast)) {
        localDescriptor = d;
      }
`;
/** Exact test-only reversal; no old packet/source/GPU evidence is repinned. */
export function restoreActorLocalDomain(source){
  if(source.split(change).length!==2)throw Error('Actor local-domain history drift');
  return source.replace(change,'');
}
