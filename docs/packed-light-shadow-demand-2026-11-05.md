# Packed Lights Before Character Shadow Admission

## Defect And Fix

The host built the character shadow producer before packing line lights and
passed literal lineLightCount0 to the existing shared reflection-demand policy.
With shadows OFF, path solver ON and one or more actual packed line lights, this
retained a CPU BVH/GPU-refit producer for a GI pass that the shader disables via
`lineLightCount() < 1`. This is a host demand mismatch, not a terrain solver trial.

`env/browser/app.js` now runs the unchanged authoritative line packing before
character producer admission and passes its exact count. No duplicate light census
or second range/cap implementation. The same midpoint-distance checks, object
order, Float32 arrays, cap and packed fields feed the renderer afterward. No
shader, geometry, image method, shadow setting or scene default changed.

Ordinary shadows ON continue building exact silhouettes. Zero packed lights
retain path-GI demand; unavailable shared policy stays conservative. On the
research host, GPU pose dependencies remain unconditional. Main's older host
does not yet implement the research GPU pose sharing; do not import that feature
or its unaccepted defaults while porting this independent fix.

## Evidence

Tests execute the actual moved packing and actual host producer block in a VM.
Near/far lights, cap-zero, cap-two, mixed objects, both scene-distance policies,
all packed arrays, CPU/GPU producers and shadow restoration are covered. Calls
drop from one producer to zero only in the proved unused path; required producers
remain. Shared WGSL guard source and f32 packing tests also pass. Independent
review found no bypassing water/glass/indirect BVH consumer in the affected state.
This is host scheduling evidence, not a measured millisecond/FPS or visual claim.

The first full suite had3778PASS/65SKIP/1FAIL in107.137s. The sole failure was a
historical cost test comparing old source hashes to today's changed app. All ten
old source files were recovered from bf4fe7c7e and checked against the UNCHANGED
saved hashes before archiving `ordinary-earth-skin-sources-20261105.json.gz`.
The test now binds old timings to those immutable sources, not current code.
Old GPU cost gate stays FAILED; it does not authorize new defaults. Focused14
tests pass after this repair. No historical timing/hash/threshold was rewritten.
Assembly checker passes; compilation/build/runtime are separate gates.
Final full suite3779PASS/65SKIP/0FAIL,105.711s; production package build passes
132.8s (app.b095f7cb25, dirty research revision). This is not a clean main artifact.

## Limits And Delivery

The general Earth FPS regression with enabled shadows/reflections is NOT solved
by this specific toggle-path fix. Current browser UI is policy-blocked; no live
GPU/visual acceptance is claimed. Research build/release/CI/public delivery state
must be recorded from actual completion, not inferred from a successful push.
