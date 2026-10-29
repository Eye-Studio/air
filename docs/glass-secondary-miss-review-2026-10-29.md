# Glass Secondary MISS Query Review

Successor implementation: docs/scene-body-query-result-2026-10-29.md uses a
returned raw distance for ALL radii, not the proposed large-body specialization
below. Numeric GPU and actual production compilation gates now pass; clean
ordinary/public release acceptance remains separate. This review is the dated
source reasoning, not the current implementation status.

Codex shader reviewer Galileo completed source-only bounded review while the
coordinator measured spatial16. No code/GPU/build work, no performance claim.

`ray-shading.js:composeGlassColor` resolves reflOrigin/reflDir with skipRing=1,
then on MISS repeats intersectGravityBody at the EXACT same origin/direction.
`glassTransmissionPrepare` repeats the same pattern outside the ring with
exitRo/exitDir. Unlike the rejected primary-MISS shortcut, no2m origin change
occurs between these secondary queries.

`resolveSceneHit` delegates to `traceSceneEx`, which calls `traceOpaqueSceneEx`
then can only replace with a positive water hit. Opaque tracing always queries
intersectGravityBodyHit, but admits it only when uGravityBodyRadius()>1.
skipRing excludes hoops/tube, not the body. Scalar and normal-bearing adapters
preserve roots/masking/minimums; global normal reconstruction does not change t.

For finite valid rays and radius>1, scene MISS therefore certifies no positive
body distance. Reflection path stays0; outside transmission pathBehind stays0
and behindDist staysarcT. This is a possible exact duplicate-query elimination,
NOT an implemented or measured optimization.

Unconditional deletion is WRONG: radius0.75, camera altitude1, inward radial
ray, no other objects/terrain gives body t=1 but the scene rejects that body
because radius is not>1. The scalar solver disables only radii<0.5. Preserve
this counterexample and the original small-radius behavior. World-free profiles
force radius0/body MISS, but do not infer that all world profiles are large.

Next bounded option is a validated large-body shader specialization for actual
planet scenes, with canonical fallback for other renderer callers. It would
remove the unused duplicate closure rather than keep it behind another dynamic
branch. Requires explicit host/frame/native capability contract, numerical
counterexample controls, actual production compiler comparison and image/cost
gates. Do not silently specialize the generic renderer or claim demo progress
from this review alone. Original full goal remains active.
