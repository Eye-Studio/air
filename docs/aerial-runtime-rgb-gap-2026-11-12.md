# Aerial Runtime RGB Compatibility Gap

Follow-up implementation: aerial-rgb-field-2026-11-12.md. Research now accepts
typed runtime RGB source with paired-texel storage; source/ABI/Naga/driver and
isolated storage gates pass. Consumer HDR/cost/default release gates remain open.
The source defect and scalar format described below are the pre-fix baseline.

## Reproduced Source Defect

Coordinator generated an ordinary unpruned clear/dry atmosphere using actual
`createRuntimeRaySourceProvider` from selected maine1cf050ed, with maxSpheres32,
worldGeometry/globalRelief/lineLighting true and primarySkyDeferred false.
`EngineAerialField.build` rejects it as noncanonical. No GPU was requested.
The same distinction is reproduced with current research factories by
`tests/aerial-runtime-transport-audit.test.mjs`.

`shaders/webgpu/ray-aerial-field.js` currently enumerates only raw shader factories
when authenticating canonical source. More importantly, it stores one vec4f
scatter/opacity layer and rescales its single alpha. Actual runtime atmospheric
transport is an AtmosphereTransport with separate RGB transmission/scatter, and
`applyProEffectsAtmos` composes baseColor*transmission+scatter. Six independent
components do not fit the existing four-component storage contract.

Therefore merely admitting the runtime provider, converting RGB transmission to
one alpha, or borrowing the old raw source would be a physically different
renderer. Do not bypass canonical anchors or claim this is a safe performance fix.
The added audit asserts the CURRENT unsupported state, not feature acceptance;
replace it with proper RGB positive/negative coverage when support is implemented.

## Next Implementation Boundary

Preserve independent RGB scatter/transmission in the field resource (for example
two storage-array layers with explicit matching WGSL/RHI layout/view ownership).
Rescale each transmission channel and corresponding scatter consistently, with
stable zero/one limits. Keep canonical per-pixel fallback, source authentication,
clear/dry/mono/shell gates and borrowed-resource lifetime. Validate actual runtime
provider and the typed field ABI together, not only the older raw test provider.

After that, Rocket eligibility is still a separate acceptance gate: current
2x2 reuse checks normals/depth/ring flags, not terrain-Sun visibility agreement.
V4 is admitted by canUseAerialFieldSource, but earlier Earth v3 HDR evidence does
not qualify Rocket v4 terrain-shadow boundaries, silhouettes, plume or cost.
Do not remove app's !rocketMission restriction without those consumer gates.

## Ordinary-State Observation

Passive Chrome read found the existing localhost4173 Ground SCENE MENU, not a
running scene. No activation/input/tab/navigation/reload occurred. Initial TCP
listing appeared empty; one server attempt terminated EADDRINUSE and created no
owned live server. Fresh trusted HTTPS requests then confirmed both localhost
and192.168.2.80 answer200 with dirty locald70e9c968/built2026-11-11T17:44:22.059Z.
Current publice1cf050ed and this local build are different; do not mix their FPS
or shader evidence. Existing server/dist and user tabs were not changed.
An optional request for permission to enter the existing Rocket tab is pending.
