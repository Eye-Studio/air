# Selected Browser Local Glass Integration

## Scope And Implementation

This closes the selected RHI/shared-builder mismatch documented in
browser-local-glass-demand-2026-10-16.md without regressing the clean branch's
stronger primaryTransmission:false omission. Ordinary Lab remains ZERO glass
pipelines/dispatches. Do not advertise a new public Lab performance gain.

When worldGeometry:false AND the loaded shared builder provides
generateGlassBypass, rhi/webgpu-pro-pipelines.js compiles aliasglass as one
ordinary glassMain with two bind groups. It preserves canonical non-ring RGB
and packAtmosphereDistance, not a raw RGBA copy. Optional raw-water adaptation
uses the loaded shared adapter. World scope retains four continuation stages.
Older builders without bypass retain their old staged path; no fake support.

primaryTransmission:false still refuses glass AND every explicit stage name,
does not generate bypass, and cannot add a pass back via an alias. Explicit
staged requests in the bypass graph fail before compilation. Tracked promises,
retry eviction, AbortSignal/disposal admission checks remain unchanged.

Read-only glassTransportRequired = primaryTransmission && !bypassGlass reports
demand independently of readiness. Resource creation refuses Local bypass.
rhi/webgpu-frame-targets.js uses one full-view dispatch for it and no glass
continuation allocation. Legacy callers lacking the property retain staged
dispatch behavior. Other families, colored-copy folding, GPU-refit and optics
are unchanged. Local glass vessels use their separate renderer; this is NOT
permission to disable their refraction.

## Verification

- New local-glass-pass-admission5tests cover one pipeline/concurrent de-dup,
  World/legacy fallback, ZERO ordinary Lab work (including older builders),
  immutable demand, forbidden allocations/stages, disposal during async shader
  validation and odd-size full-view dispatch. Capture-only mock device.
- Existing ground-menu cancellation test retains the late-submit assertion;
  added its new closure dependency explicitly, not removed the test.
- Clean final1108PASS/1skip,0FAIL, web buildPASS4.3s:
  .air-agents/local-glass-clean-tests-20261017-v2.log and
  local-glass-clean-build-20261017-v2.log.
- Current shared exact-entry/drift guard tests2PASS:
  .air-agents/local-glass-shared-entry-tests-20261017.log.
- Selected actual factory capturev17:World21modules/fourglass,Local18/oneglass,
  opaqueLocal17/ZEROglass. All56modules NagaPASS. Actual code/layout capture,
  not mock claim of driver compilation. Archive capture-world/local/opaque.
- Finalv18 treedcac9737714a4b56994eff875d8a4a6f603bc99c: full1113tests/
  1095PASS/18FAIL (previous19). The world-capability regression now passes;
  no expectation deleted. v18 code/layouts all56 byte-exact to v17 captures,
  module-continuity.log. Final metadata-only correction also reports false
  for opaque scenes using older builders; corresponding test expanded.
- v17 source browser runtime in reused Chrome1570323004:
  https://localhost:4198/?qa=lab-back&framePerf=1&primaryTransmission=full .
  Explicit full-control flag exercises the bypass rather than ordinary omission.
  Actual log compilingglass/readyglass82ms, no glassPrepare/Expand/Lighting/
  Compose this boot;0GPU/console errors. Frame displayed and image inspected.
  82ms is a warm/uncontrolled combined event, NOT cold compile acceptance.
- Archive .air-agents/local-glass-browser-20261017/ contains scene.png,
  dom.txt,console.json. Screenshot SHA256
  AA3F7AFBD096CA114C18A93CC5E2B9520A6172121CC8EC3C72A72F489277AB2B.
  Non-glass suit/visor/floor/reflected-sphere image retained in this framing;
  not bit-exact image comparison or all optical/animated-shadow acceptance.

## Limits And Continuation

Browser still has RAF~1005ms/downclocked GPU; NO ordinary-FPS or VRAM claim.
No native change/rebuild needed: same existing shared bypass generator; dated
native HDR evidence is not rerun acceptance. No new paid worker/retry or
independent review this turn; coordinator checked state/scope/lifecycle and
fixed opaque demand metadata before final snapshot.

HTTPS server56268 now servesv17 source, intentionally live. Previous65778
v14 server was stopped only after checking owned listener command line.
Tab remains marked handoff. v18 differs in the opaque metadata condition/test,
and all emitted shader modules/layouts matchv17; do not call live pagev18.

Clean checkpoint still has older shared builders and the default ZERO-pass Lab.
Mixed source still18failures; source publication is not main promotion/site
deployment. Remaining reflection/water/upscale/medium contracts, full water,
native/browser parity, normal frame budget and all original goal gates remain.
