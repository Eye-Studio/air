# Leaf Lighting Dispatch Candidate

## Source And Invariants

Clean rocket-world-release candidate based on9a9bb9b7. Glass lighting previously
iterated up to3 legs and4 terminal leaves inside one invocation; specular iterated
up to4 leaves. `ray-glass-transport-builder.js` now maps leg=z/4, leaf=z%4.
`ray-specular-transport-builder.js` maps leaf=z. Shared `ray-pass-manifest.js`
declares lighting workgroupsZ12/4; prepare/expand/compose retain depth1. The
generic `rhi/webgpu-glass-transport.js` already propagates those depths, including
each diagnostic stage and tile dynamic offset. Consumers must use this shared
stage plan, not assume every shader dispatch has depth1.

Bounds/capacity checks precede record access, marker guards precede base/parent
loads, leg count precedes parent access, and leaf count precedes leaf loads.
Every live lane writes only its own leaf.color; never store a whole parent or
pixel from concurrent lanes. Record strides3024/1024, shade helpers, sampling,
Fresnel/Beer/atmosphere policy, composition order and resource bindings remain
unchanged. No additional rays, quality reduction or extra compute pass.

Historical hashes are NOT repinned. `tests/helpers/leaf-lighting-history.mjs`
admits only the exact reviewed entry-tail rewrite, then restores old loops for
frozen-history assertions. Mutation/duplicate controls reject changed guards.
Marker-store fixture extracts the real current guard prefix before lane mapping;
it remains a marker/preload witness, not the full concurrent lighting test.

## Verification

Cursor job leaf-lighting-ownership-tests-20261025-v1-ba72d541 ran from the correct
clean9a9bb9b7 snapshot,145.04s/exit0/one allowed file/no violations. Its initial
tests correctly failed absent production changes. Coordinator integrated after
review, removed an unsupported extra manifest-metadata assumption, and adapted
guard checks to actual named count variables. No paid retry/live worker.

`tests/transport-leaf-lighting.test.mjs` checks dispatch metadata, guard order,
unique color store and independent CPU coverage. `tools/leaf-lighting-fixture.mjs`
builds numeric fixtures using actual production entry bodies and real record
layouts. Its deterministic light stub atomically counts calls and returns seeded
color. CPU expected records preserve all inactive/poisoned/padding bits. This is
concurrent ownership validation, NOT physical light-transport equivalence.

Run `node tools/leaf-lighting-fixture.mjs .air-agents/leaf-lighting-fixture.json`
with a fresh output path, serve the source root using the trusted local HTTPS
helper, and open tests/transport-leaf-lighting-gpu.html in the existing tab.
Actual Chrome GPU: glass48 cases/specular12 cases PASS exact complete records
and unique witnesses. Both deliberately missing-last-lane controls were rejected.
No console/GPU errors. Files are generated QA artifacts, not game assets.

Explicit Naga validation passed full production lighting modules and fixtures.
Sequential full suite1214 tests/1213PASS/0FAIL/1SKIP,42.29s. Assembly11passes and
web build passed (app.5a5eab9af3.js, character8ecc56d22b). No native app runtime
claim; its current monolithic renderer does not execute these browser stage plans.

## Runtime Result And Next Decision

Same ordinary HTTPS4202 Rocket tab rendered after all base reflection stages,
console errors[]. DirectPrepare9.740s; new GlassLighting82.176s and
SpecularLighting77.307s; SpecularExpand14.590s/Atmosphere5.735s. HUD around1Hz.
These are observed compiler times, NOT matched cache-controlled A/B or FPS.
The earlier GlassLighting93.109s cannot support an11.7% improvement claim.

Leaf dispatch is correctness-checked but has NOT met compiler-time/performance
acceptance. Do not publish it as a solved startup issue. It removes outer loops
without shrinking shadeInternal's heavy local-shadow + sun/cloud dependency
closure. Next meaningful decomposition must split that lighting work itself,
preserving sequential color math, emission/passthrough/sky policy, water terminal
attenuation and composed output. Do not keep changing dispatch dimensions hoping
to fix a still-large lighting algorithm, or lower quality to claim acceptance.

Full rocket mission, native/platform parity, water/world and foreground FPS goals
remain active. Candidate stays separate from public main until runtime acceptance.
