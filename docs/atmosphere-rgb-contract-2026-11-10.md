# Local RGB Atmosphere Transport

Follow-up runtime integration: `atmosphere-rgb-integration-2026-11-10.md`.
This document preserves the initial isolated candidate and its then-open gates;
read the follow-up for current source wiring, adapters and execution evidence.

## Implementation And Scope

Research-only `shaders/webgpu/ray-atmosphere-transport.js` exposes
`EngineAtmosphereTransport.createProvider`. It adapts the canonical source
factories to return a local `AtmosphereTransport {scatter, transmission}` rather
than reducing RGB transmission to luminance alpha. Scalar sky, finite-surface,
point-origin and finite-path consumers multiply incident RGB component-wise.
The same scalar density, coefficients, sampling locations, quadrature loops,
source units and short-path/underwater ownership guards are retained.

The cooperative COMPOSITE already holds transView in registers. Its local result
and callback now use the struct; the final output stays vec4 HDR. No texture,
binding, uniform layout, query pool, sample count or extra integration was added.
The standalone cooperative SEGMENT API remains the old vec4 storage contract;
it is deliberately not wrapped as though it were the final compositor.
Raw factories and the existing runtime provider remain unchanged. This provider
is NOT registered in browser boot or native export and is NOT deployed.

This avoids a second atmosphere integral or lossy inversion of opacity. Naga
and source operation-count checks do not measure registers or game FPS.

## Actual Numerical GPU Evidence

`tools/atmosphere-rgb-gpu.mjs` executes canonical scalar and actual cooperative
quadrature against an independently calculated homogeneous-medium closed form:
RGB Beer transmission and constant-source scattering including Sun attenuation.
Sixteen cases cover four path lengths, three densities, atmosphere disabled,
zero density, zero solar power and solar occlusion. Colored incident light tests
component-wise composition. It is not a procedural star/population or game view.

Owned RTX3060Ti/D3D12 child23012 completed successfully in0.798s. Both kernels
pass the closed form; original scalar-alpha controls fail it. Missing dispatch
preserves poison in the reused numeric runner. Scalar/cooperative transmission,
scattering and composed RGB agree within2e-6+3e-5 relative tolerance. At optical
depth100000/density1 the old scalar transmission exceeds the blue Beer channel
by more than8x. Dark/blocked Sun retains extinction; transparent paths retain
the incident background. No GPU errors were reported.

Initial child8388 passed scalar but failed cooperative parsing because the
fixture callback omitted the canonical space in its vec4 parameter signature.
Naga identified the unconverted field access. Only that fixture spelling was
corrected; failed artifacts remain under `.air-agents/atmosphere-rgb-gpu-20261110`.
A separate module-only diagnostic confirmed the scalar shader had no messages;
it was not another accepted rendering run.

Archive `docs/evidence/atmosphere-rgb-20261110/gpu.zip`:18163bytes,
SHA256 `c67774e101f3a8c81dd7009c43a608f457ce79dd57b37d19d37eb7cad0a1611e`.
Evidence tests authenticate it, regenerate exact executed source/expected values,
inspect raw float output and require the old opacity control to fail. No old
archives were repinned. The numeric tool reuses the existing owned-process and
GPU numeric runner instead of creating a separate device/test framework.

## Source And Type Checks

`tests/atmosphere-rgb-transport.test.mjs` checks unchanged raw factories, explicit
provider ownership, idempotent source conversion, preserved loop/query counts,
point-core adaptation, all primary consumers and unchanged segment API.
Existing Naga validates14 complete dry/wet pass modules plus the cooperative
compositor:15total, no new bindings. This is not dispatch/image qualification
of those15 complete modules. Focused RGB/cooperative/solar evidence:18passed,
0failed/0skipped in2.253s. No fresh full repository, Cargo, browser or Metal run.

## Integration Gates: Still Required

Anscombe Codex review completed/closed; no edits or GPU work by that worker.
The following are concrete blockers to default activation, not optional polish:

- `sky-query-resolved.mjs` hard-codes the vec4 integral return signature.
- `ray-direct-sky-query-builder.js` extracts a void prefix by replacing only
  vec4 zero returns. Typed identity returns must also become void returns.
- `indirect-sky-continuation.mjs` hard-codes its point-path return signature,
  prefix zero return and resolved `.rgb` accessor. Preserve readiness/origins.
- `rhi/late-raster-atmosphere.mjs` uses raw factories; its replacement shader in
  `shaders/webgpu/late-raster-atmosphere.mjs` still composes scalar alpha. Route
  the paired producer/consumer together, preserving late-pixel/underwater guards.
- Secondary-origin transforms must retain camera/relocated core equality and
  water ownership. This color correction does not fix existing ordinary
  secondary-origin semantics by itself.

After those adapters: wire the SAME provider into browser/native, validate all
active exports and real scalar/cooperative/late-raster frame composition, compare
ordinary appearance and matched GPU cost before promoting a selected release.
Do not repeat the unchanged homogeneous Beer probe as a substitute. Original
user daylight-star/sunrise images, Metal and full goal acceptance remain open.
