# Browser shared physics host

## Implementation

The browser facade in `engine/physics/engine.js` now injects
`engine/physics/orbital-mesh.js` into the Jolt adapter. Orbital contact geometry
comes from `physics_wasm::orbital_shell`, also used by the native integration.
The old JavaScript mesh remains a reference for tests, not a solver fallback.
`index.html` loads the bridge before the physics facade.

WASM and Jolt loads share in-flight promises. Disposal is terminal and checked
after asynchronous import and initialization, including failure paths. Menu
return and pagehide dispose the owner. Orbit waits for requested Jolt readiness
before simulation. No global mesh-generator replacement is used in production.

WASM memory can grow while building contact meshes. Cached sphere-buffer views
are refreshed before fallback writes, after fallback steps and after Jolt steps.
The bridge validates i32 cell endpoints before wasm-bindgen coercion and frees
each returned mesh even when reading its arrays fails.

## Reproduction And Evidence

From the selected source root, build the web-target package with wasm-pack:
`wasm-pack build physics_wasm --target web --release --out-dir pkg`.
Run `node native/tools/probe-orbital-browser-host.mjs`.
This uses the optimized web WASM, production facade and actual Jolt runtime;
it poisons the legacy JS generator and forces real WASM memory growth.
Both ordinary and 1.5e11m-translated cases pass 2400 mixed-timestep steps,
all grounded, with maximum gaps 3.169mm and 3.247mm against the unchanged 5mm
gate. It also checks terminal adapter/facade disposal.

`tests/physics-core-lifecycle.test.mjs` adds 20 mock-loader/lifecycle tests,
including deferred import/init disposal and detached-view replacement. These
are distinct from the real-Jolt probe. Selected full suite: 1112 passed,
one skipped, zero failed. Selected web build passed (app bed1ff439e), but that
dirty-tree bundle is not publication provenance.

## Limits

No new rendered browser image, GPU frame-time or M4 measurement is available.
Computer Use previously stopped on an active-URL safety check; no alternate
browser surface was used to bypass it. This source milestone is not visual
acceptance, a deployment, native scene parity or a long-run heap measurement.
Primary native integration remains separately scoped WIP. The parent orbital
filter candidate and its GPU numeric evidence are described in
`orbital-distant-rib-filter.md`; solver travel cannot prove that image fix.
