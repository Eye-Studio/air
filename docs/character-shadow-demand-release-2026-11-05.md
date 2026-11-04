# Disabled Character Shadow Producer Release

## Scope

Based on public main849e9d537. Only two runtime sources change:
`engine/render/reflection-demand.js` and `env/browser/app.js`. No WGSL, native,
RHI, assets, dependency versions, solver settings or enabled-shadow path changes.
Experimental GPU skinning/mobile/replay candidates are not imported.

The shared predicate retains a character shadow producer unless global shadows
are explicitly disabled and indirect lighting cannot consume it. Path indirect
sun visibility ignores the global shadow switch. The early browser call uses
zero line lights conservatively, retaining every path-mode frame. Missing
policy also retains work. CPU BVH and optional GPU refit inputs are omitted only
on proven unused ray-mode frames; raster actor, sphere/capsules and independent
ray-subset policy remain intact. Per-frame null packets and scene-buffer metadata
reset prevent stale BVH selection; re-enabling builds the current pose.

This fixes the cost of an OFF feature. It does not claim faster default-enabled
Earth rendering, shorter Solar compilation or native scheduling parity.

## Evidence

The isolated implementation89754aaae was independently reviewed and tested:
3398 total Node tests,3343 passed,55 skipped,0 failed; final extra sequential
packing test included in11focused passes. Its actual existing Chrome4 tab
1570324723 loaded ordinary Earth, switched ray shadows OFF (CPU refit rolling
median0 after76disabled samples), then path/OFF retained BVH, then restored
ray/ON; console errors[]. That candidate included unrelated experimental source,
so it is not the release artifact or foreground-FPS acceptance.

Release tests are separately ported to the actual main baseline. They cover
CPU/GPU producer gating, path GI, missing policy, independent ray subsets,
f32 boundary/unknown input conservatism and successive CPU/GPU packet ON/OFF/ON.
Kierkegaard owns the three test files; coordinator owns runtime integration.
Release build, full tests, exact release browser checks and delivery results
are recorded below as they finish; none are implied by the candidate results.

## Release Checks

Actual `node tools/build.mjs` completed206.5s. All required input/hash preflights
remained enabled; the existing SHA-verified BMNG pyramid was reused, not cooked
again. Dependencies/geodata reused declared existing stores and the existing
WASM package. No new server, npm download or compiler process window.
Build outputs: app.eb81d98d7d.js, character.4a2db084e1.js,
styles.be87a848e6.css. Local provenance correctly says849e9d537 with local
changes; it is not a clean revision attestation.

Release `npm test`:2962total,2928passed,34skipped,0failed,61217.7233ms.
Focused11passed; shader assembly passed (not GPU compilation evidence).
Independent release integration review found no regression. Diff againstmain
contains no shader, native or RHI changes.

The exact release app bundle (SHA-256
`eb81d98d7d965a0a4d8f675a62c1150f97d639d8347fdaa66cd35e8902cf8e12`)
was staged under existing HTTPS `/tests/shadow-demand-release-20261105-v1/`.
Borrowed character/CSS bytes were independently hash-equal to this build.
Existing QA tab loaded Earth from its real menu; Jolt collider/resident terrain,
atmosphere and reflections reached ready; initial console error query[].
CPU shadow producer and analytical shadows selected. Actual UI OFF transition
was exercised after the initial ON frames; later checks/delivery below remain
separate from this startup evidence. Mostly1Hz scheduling is not foreground FPS.
Exact release OFF branch produced59 zero-cost GPU-input-subset samples in CPU
producer mode, confirming the explicit no-producer branch ran; console errors[].
UI restored shadows ON after those frames. No cold shader/FPS gain is inferred.

## Explicit Non-Goals

Primary Earth GPU and NVIDIA startup remain open. The previous Solar visibility/
color split was already cost-rejected; no unchanged repeat was launched.
Windows executable quarantine remains a separate unresolved release blocker;
this browser-only source promotion does not restore or execute that artifact.
