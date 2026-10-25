# Scene Light Capability And Native Stage Export

## Lamp-Free Shading

shaders/webgpu/ray-line-lights.js::createRayLineLightShadingWGSL(lineLighting=true) preserves
the exact original full shader (SHA2567045ea589cf636ab88a891da2cc75135b5dc99d72a078f7fd986e23e9072542a).
Explicit false emits only the zero shadeLineLights result, identical to the
original zero-count loop. No point/sun/headlamp/material/water calculation changes.
Both manifest shading lists forward the typed capability; staged and plain RHI
families receive the same value. Function-body tests preserve ALL remaining
shared helpers, not only a handful of lighting wrappers. Scratch ABI/order intact.

env/browser/app.js derives presence from authored sceneObjects, not video toggles or camera
distance. Lab lamps keep the full path; current lamp-free world scenes omit it.
RHI setScene rejects any later nonzero packed lamp count before frame mutation,
refit or upload. Adding lamp topology requires recreating this capability-scoped
renderer; transparent streaming/promotion to a larger capability is NOT implemented.
External callers default true. This removes unused shader dependencies, not light
contributions. No new effect pass or user-visible quality setting.

tests/line-light-capability.test.mjs executes extracted production setScene with
CPU/GPU/no-character producers, tests strict booleans/default/full equality,
canonical retained bodies, manifest/host forwarding and actual affected Naga.
Gauss independent worker initial8PASS1SKIP (validator unset), coordinator9PASS
with explicit validator plus all-retained-function checks. Worker closed.
Existing host/lifecycle fixture contexts now supply the new typed option/object
list; radiometry tests inspect assembled full WGSL, not the first JS string stub.

## Browser Evidence

Same existing Chrome tab, HTTPS4202, qa=planet-shadows fixed daylight/time12.5,
same viewport/pixel scale/GPU-refit selection, no real line lamps in either arm.
tests/line-light-capability-runtime.html changes ONLY the shader capability and
rejects a host that actually declares lamps. Full base passes READY, images
inspected and console errors[] for full/absent/full controls.

Observed compile ms (full / absent / full reverse): Direct local11874/2077/7294;
Glass local10235/2424 (reverse recorded in browser logs); Specular local
8172/2182/8059. Cache state/driver clocks were not reset, so these are observed
startup times, NOT controlled cold-cache ratios or an every-adapter1s promise.
Solar remains heavy: absent Glass solar12108ms, Specular solar7949ms.

Fresh rolling120 GPU samples: frame20.45/20.38/20.45ms, Direct6.42ms throughout,
Specular4.72/4.65/4.72ms. This is NOT a meaningful FPS optimization. It addresses
compilation/dependency scope. Terrain/Jolt9/9 chunks active in fixed planet QA.
Ordinary Lab all enabled base groups ready, lamp reflection/character/shadows
image inspected/errors[]. Lake surface/underwater QA full base ready/errors[];
optics/waves/foam/water performance were NOT accepted as fixed by this change.

## Native Export And Actual Backend

native/tools/assemble-shaders.mjs now loads canonical continuation/tile/lighting
builders and emits ray-staged-manifest.json schemaVersion1 plus19 WGSL files
under generated/ray-staged/. Families Direct5/Glass5/Specular5/Glossy4 use exact
shared entrypoints/order/read-only ownership/Z depths/tile manifests/record ABI.
Generic native profile remains world=true/water=true/lineLighting=true;
this is not scene-specific native shader admission yet. Existing monolithic,
plain Pro, post/blit outputs remain intact. --out-dir supports isolated tests;
unknown/missing/duplicate flags reject before writing default outputs.

native/build.rs uses serde_json, not a hand-written JSON scanner or a second
hard-coded pass list. It validates schema, safe unique paths, graph metadata,
directory membership, exact compute entrypoints and all19 modules through Naga;
monolithic SPIR-V generation stays. Cargo watches authored inputs including
native-blit.wgsl, NOT its generated ray.wgsl output. Actual second cargo check
reports Fresh gl-native in0.28s with no build-script execution.

tests/native-staged-export.test.mjs compares actual stage bodies/metadata with
current shared factories, tests temp-output isolation, original monolithic body,
canonical stage contracts and Naga, CLI rejection and source watch ownership.
Source generation/Naga alone do not prove native pipeline creation.

Actual command: cargo run --offline --manifest-path native/Cargo.toml
--bin staged-compile-probe -- vulkan. RTX3060Ti/Vulkan created all19 real compute
pipelines with validation error scopes, no failures. No scene resources/dispatches,
image, frame-time or native game parity claim. Probe admits this adapter's limits
and storage-format feature; it is not a portable minimum-device policy.
Examples(ms): Direct prepare14678.5/local8331.1, Glass expand6569.3,
Specular local12867.2, Glossy expand111982.9/local37657.4/compose753.8.
These expose a major unresolved compiler problem; stages are NOT small enough.
Next work must reduce traversal/continuation dependency complexity, not just
increase the number of stage labels. Metal/DX12/staged native frame execution
remain unverified; the live native game still executes its monolithic path.

Cursor native-staged-export-20261025-v1-e5d2ca88 timed_out300.74s with only three
allowed source drafts, no report/violations. No paid retry. Coordinator reviewed,
integrated assembler/tests, replaced the parser/list draft, added actual probe,
fixed CLI/input-watch contracts and executed all acceptance checks above.

Full suite1318tests/1317PASS/1SKIP/0FAIL,11.00s (explicit Naga); later explicit
native lineLighting=true metadata and recursive isolation snapshots pass focused
checks. Native final cargo check passed; no second expensive GPU probe required
for the metadata-only explicit true (all WGSL unchanged).

## Publication

Runtimeca8a1571cfa53f5554a1bb93861cf2862a66c5a6 pushed to main/release branch;
source audit clean, final production build PASS. Actions40179125439 build
121126170653/deploy121127121428 SUCCESS. HTTPS verifier confirmed builtAt
2026-10-25T09:08:20.727Z, app99f4e44d17.js1505420B, character8e2f5a5163,
unchanged UI asset hashes. Ordinary public Earth all base groups READY/errors[];
free-camera input works, but inside-house/below-terrain views do not establish
outdoor quality. Public Lab all enabled base READY, camera turn/character/
lighting/reflections/shadows image inspected/errors[]/Menu passed. No global
FPS claim from these ordinary views. Left public menu; owned4202 stopped/no
listener, existing4173 preserved. No workers/probe process or native window left.
Original water/world/geography/XR/rocket/native parity goal stays active.
