# Authentic Solar Leaf Inputs

## Reason And Scope

Current03116 Earth SpecularSolarLighting costs11.010ms and Expand8.192ms.
The old b441 frame22/tile5 capture contains Prepare output, not reflected hits
or post-Lighting leaf colors. Sun-direction queries at those reflected origins
are counterfactual, not authentic Solar callers. Do not use them to justify a
Solar optimization. Source audit confirms Solar handles both sky integration
and shaded surface Sun visibility/atmospheric attenuation.

This successor captures actual dry compact leaf records AFTER local Lighting
and BEFORE Solar on the original encoder. It does not change WGSL, pipelines,
layouts or ordinary bundles. It is diagnostic source attribution, not a speedup.

## Implementation

Research paths:
- tools/candidates/transport-workload-host.mjs adds an explicit optional
  after-specularLighting capture point. Default remains original Prepare mode.
  Actual Prepare/Expand/Lighting/Solar source identities and scene ownership
  must match; copies run immediately after Lighting.end, before Solar/tile reuse.
- tools/candidates/transport-workload-owner.mjs keeps existing mono, same-frame,
  resize, uniform/relief generation, submission, mapping and retirement guards.
  Solar mode requires both extra source stages and emits explicit capturePoint.
- tools/candidates/solar-leaf-workload.mjs owns AIRSLF01, strict canonical JSON,
  eight ordered SHA-256 sections, zero alignment padding, bounded bytes and owned
  copies. Layout-aware classification preserves pixel IDs and production ordering
  of sky/unshaded/emission branches. Inactive payload poison is not interpreted.
- tools/stage-solar-leaf-qa.mjs validates frozen03116 build/HTML/bundle hashes,
  bundles only the diagnostic overlay and starts it before unchanged production
  initialization. Original root build-info/assets/routes remain untouched.

UI displays only bounded counts/scope, not tens of thousands of record IDs.
Full raw records remain in the downloadable versioned packet. Capture storage
is allocated only for one explicitly armed tile; borrowed device/buffers are not
destroyed by the diagnostic. Three owned readbacks are retired after mapping.

This packet is NOT a full standalone Solar replay: other scene geometry/material/
texture resources are absent. Post-Lighting classification alone does not prove
the distribution or cost of individual atmosphere/shadow queries. A follow-up
must preserve authentic production guards/call sites rather than substitute Sun
rays at arbitrary reflected origins. No public/native/FPS acceptance is claimed.

## Verification

29focused tests PASS: strict packet ownership/tamper/budgets/classification, old
codec compatibility, actual host/transport/uniform signatures, copy ordering,
generation rejection, failed submission, retirement and mapping cleanup. A
negative host test mismatches only Prepare: Solar capture fails before copying
or publishing. Independent Codex source review identified that missing Prepare
identity check; coordinator fixed it and reran tests. No paid Cursor retry.

Actual Chrome3/replayTab run is loading frozen03116 with overlayb16842947db6 at
/ground/solar-leaf-runtime.html?scene=earth&qa=planet-shadows&framePerf=1&gpuPassPerf=1&gpuStagePerf=specular&gpuBurst=1&gpuBurstStart=manual.
It reuses the existing trusted HTTPS4173 server; no new server/native window.

Actual run reached required readiness and captured frame48/tile5,256x256 at
pixel256,256 within788x559 transport.37296316B AIRSLF01 packet downloaded and
independently decoded with all section hashes/metadata/layout checks. Packet
SHA256 a817897f0069b6094d21f8a22148e322a3cc0d8d02d25caf635a5865584e4d85.
5052active leaves:913sky/4139shaded surfaces;60484disabled reflections. Of the
shaded surfaces3418are gravity body,0character and721other. This is ONE tile,
not the full-frame population or a per-query cost measurement.

Raw packet is retained compressed as solar-leaf-03116-tile5-frame48.airslf.gz
(13153470B); report solar-leaf-03116-analysis.json in the established evidence
directory. `node tools/analyze-solar-leaves.mjs <packet[.gz]> [report.json]`
reproduces the summary and four actual source hashes. No packet mutation or
reconstruction from reflected origins was used.

The download succeeded despite a Browser Use wait timeout. The tool then lost
debugger attachment to the existing QA tab; subsequent native-window control
was stopped by its URL-confidence safety check. No security bypass, new tab,
browser restart or other-tab closure was attempted afterward. Latest app error
list before download was empty. Scene retirement and post-download screenshot
are UNVERIFIED; last known tab was the ready scene at diagnostic1Hz. Do not
claim that the browser tab closed or repeat the already successful download.
