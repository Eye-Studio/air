# Inactive Character Ray Capability: Research Closed

## Decision

Not a production performance fix; no main promotion. Browser ordinary actors
already use raster composition with characterInRayScene=false. Native packs
cameraUp.w=0. Removing an unexecuted linear triangle loop is therefore not a
runtime bottleneck fix. Separate bounds research58af1073 also remains closed.

This isolated candidate removes the unreachable call at WGSL generation time
using characterRayGeometry=false. Generic generation defaults true and retains
the original scene source byte-for-byte. Real BVH character shadows, raster
actors, world geometry and water remain. Browser admission rejects a conflicting
ray-visible actor before updating frame state. No default change is published.

## Actual Complete Pipeline Creation

RTX3060Ti NVIDIA617.42. Same source bytes exported by
tools/character-ray-capability-fixture.mjs. Timings are sequential host wall
times, not controlled cold-cache comparisons or GPU execution/frame costs.

| Complete Module | Reference | Candidate |
| --- | ---: | ---: |
| Vulkan Expand |1802.845ms|1825.959ms|
| Vulkan Solar |18870.848ms|19070.569ms|
| Chrome WebGPU Expand |4967.200ms|4716.400ms|
| Chrome WebGPU Solar |32574.100ms|identical source, skipped|

Expand93857B versus98444B is a source reduction, not meaningful proof of a
startup win. Solar85799B has identical SHA256 in both variants. All actual
pipeline creations completed; Chrome validation errors[]. Device destroyed
after completion. No dispatch, image equivalence, FPS or full-scene acceptance.
Do not repeat this unchanged method as a promising performance optimization.

Raw fixture, source hashes, Vulkan log and browser DOM report/screenshot:
docs/evidence/character-ray-capability-2026-11-02/.
The browser test reused Chrome3/tab1570325110 and existing trusted HTTPS4173.

## Independent Review And Limits

Codex validator Aquinas completed read-only review of six source files. No
present correctness regression identified. Native generated capability tuples
do not yet describe characterRayGeometry, so future native ray-visible actors
would need explicit admission/metadata extension. Browser guard test extracts
the guard rather than instantiating the complete RHI. These remain open; do not
describe this research branch as production-ready native capability support.

Five focused tests previously passed including actual complete-module Naga;
the review itself ran no tests/GPU. No full-suite or native game parity claim.

## Next Workload

Return to actual full-scene costs, not inactive source. Canonical planet ground
in ray-scene.js has reflectivity=0 and roughness=.82; claims that every ground
pixel traces a mirror reflection are false. Expensive reflected body/sky rays
originate from reflective scene objects. Preserve settings and current terrain
source in a bounded complete-frame profile before selecting the next change.
