# Glossy Primary Queries And Water Expansion

Continues scene-light-native-stages-2026-10-25.md. Full platform-parity goal
remains active: this does not complete native execution, water quality, world
terrain, XR or rocket staging/mission.

## Implementation And Invariants

`shaders/webgpu/ray-glossy-transport-builder.js` separates the previous fused
expansion into center, rays and expand. Center queries the canonical center
reflection and publishes its hit, blur, emissive flag and dependent ray count.
Rays dispatches five offset lanes, i=z+1, each tracing only its eligible offset.
Expand dispatches six sample lanes, consumes the stored primary Hit and expands
water secondary geometry or packs the original opaque leaf. It does not call
traceScene. Canonical traceWaterSecondaryGeometry is unchanged.

Sampling formulas are extracted from the guarded canonical serial policy, not
independently reimplemented. No reduction in samples, distance, Fresnel branches,
water attenuation or shading quality. Center still determines offsets before
they launch. Each concurrent lane writes only its own sample; center alone
writes count/blur/header and sample0. Inactive tails need not be read or cleared.
Scratch stays5344B/pixel with identical ABI and bounded tile reuse. No new
buffers, no full-frame continuation allocation.

`ray-pass-manifest.js` descriptors now run prepare/center/rays/expand/lighting/
compose with Z1/1/5/6/12/1. Existing generic browser pipeline/readiness/tile
owners consume this contract. Glossy remains demand-selected, not mandatory
for every scene. Native assembly exports the same21 shared staged modules
(six Glossy, five each Direct/Glass/Specular); native game execution remains
monolithic and is NOT upgraded by this catalog change.

The serial glossyStageExpand helper remains a numerical/diagnostic reference;
reachable-helper selection excludes it from production modules. Historical
projection tests reconstruct only its old orchestration and retain all frozen
shader hashes, rather than repinning unrelated transport code.

## Reproducible Checks

- `AIR_WGSL_VALIDATOR` selects the existing Naga executable. Final full suite:
  1329tests/1328PASS/1SKIP/0FAIL/11.42s. Stage/runtime-control tests4PASS.
- Native Naga validates all21 modules. Offline cargo check for gl-native and
  staged-compile-probe passed, with existing dead-code warnings.
- `cargo run --offline --manifest-path native/Cargo.toml --bin
  staged-compile-probe -- vulkan glossy` creates six actual RTX3060Ti Vulkan
  compute pipelines. Observed ms: prepare13.9, center546.7, rays523.8,
  expand3728.2, lighting149.9, compose18.7. Old full-profile expand was111982.9ms.
  Driver caches are uncontrolled; unchanged lighting is cached. These are not
  controlled cold-cache ratios, all-device one-second acceptance, dispatch or FPS.
  Optional strict graph selection avoids rerunning unrelated expensive probes.
- `tools/glossy-expansion-fixture.mjs` emits the exact tiled entry bodies and
  ABI plus deterministic external scene/water-geometry stubs. Run generator
  to a fresh JSON, serve beside tests/glossy-expansion-gpu.html on trusted HTTPS.
  Browser GPU PASS:424288 finite semantic words, max error0,3665200 untouched-word
  checks. All1..6 ray counts, sky/opaque/water, near/fade/far/emissive controls,
  entering/exiting/TIR, partial tiles, excess Z and NaN-poisoned scratch reuse.
  All three missing-center/rays/expand controls detected. This proves expansion
  orchestration/ownership with stub geometry, NOT full scene/shading equivalence.
- `tests/glossy-expansion-runtime.html` is loopback-only fused/split control.
  Fused retains serial transport and empty center/rays dispatches to keep the
  same host graph; it is not the original four-pass overhead baseline. Initial
  control removed tile markers and failed boot; corrected and covered by a
  test that actually assembles the tiled control. Do not mistake it for a
  production failure. Same existing Chrome tab used throughout.

## Runtime And Open Limits

Local split fixed Lab image inspected, console errors[]. First split and fused
rolling120 GPU medians14.22ms, Glossy3.28ms each; Direct5.11/5.18ms. Initial
reflection blur preference was off; later enabled Poisson through the UI. These
observations do not establish a heavy-Glossy performance improvement, nor a
100FPS guarantee. Numerical GPU acceptance is separate from ordinary images.
Poisson split re-entry:GPU14.29ms/Glossy3.34ms, n120. Original off preference
restored through UI. No new split errors; tab log retains the earlier fused
wrapper failure at09:37:06UTC, which must not be counted as a fresh split error.
The native probe does not bind resources or execute frames. Native staged
frame execution and heavy local/solar shader decomposition remain open.

Cursor read-only review completed142.59s but bridge used dirty-primary snapshot
fa4e4fa1, not candidate9286e96a. Its ownership guidance was useful; native pro.rs
and candidate-test findings from that divergent snapshot are not this tree's
acceptance evidence. No retry. Codex Herschel implemented only fixture/tool/
tests; coordinator reviewed, made test portability/fixed local fixture URL
corrections, and executed actual GPU acceptance. Worker closed.

## Publication

Runtime6b27315aa95f3cb71ada5ac8f3d950a952f363ba pushed non-force to main and
codex/rocket-world-release-20261025. Clean source audit and post-commit build
passed. Actions40182224098: build121135484259/deploy121135713932 SUCCESS.
HTTPS release verifier passed exact revision, HTML, five bundles and UI assets.
Public built2026-10-25T09:49:53.809Z, app.c7d317395e.js1509162B,
character.8e2f5a5163.js835212B, styles.be87a848e6.css; landing hashes unchanged.

Same existing Chrome tab, ordinary public /ground/?scene=lab-room, no QA or
performance overrides. Base stages READY. Enabled Poisson through actual
settings, all six Glossy stages READY: prepare114ms, center494ms, rays517ms,
expand2348ms, lighting3892ms, compose205ms. Caches uncontrolled. Image inspected,
Right/W movement accepted; no new errors since public navigation09:55UTC.
HUD~80-100FPS varies, not controlled performance acceptance. Restored original
off preference and returned through Menu to public /ground/ successfully.

Owned QA4202 stopped, no listener; original HTTPS4173/PID27048 preserved. Native
probe terminal, worker closed, no native window opened. Documentation-only
publication follow-up need not deploy another identical runtime.
