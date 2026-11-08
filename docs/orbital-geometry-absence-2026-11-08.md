# Explicit Orbital Geometry Capability

## Cause And Implementation

The browser forest authors `orbitalRing = null` and requests no primary
transmission. That did not previously prove an orbital-free shader: shared
`ray-scene.js` synthesized hoops/tube for every nonzero gravity-body radius.
The RHI consequently rejected the forest's first frame as requiring primary
transmission. Merely removing this guard would leave incorrect intersections.

`createRaySceneWGSL({orbitalGeometry:false})` now removes exactly the complete
canonical hoop/tube hit branch. Its default/explicit-true WGSL remains byte
identical (SHA256 `0d254e7d564e0f16c8b454e6ea126ccdb1b474270450cd9f3071ff24b9d76efb`).
The shared pass manifest forwards the capability through all four scene chunk
sites and all finalized transport graphs. Planet, spheres, boxes and character
queries remain intact. Malformed options and ambiguous branch markers reject.

The browser sends actual ring presence to both renderer creation and each
frame. `rhi/webgpu.js` validates a strict boolean; an absence-specialized bank
requires an explicit false frame declaration before publication/encoding.
Water and world guards remain independent. Pro atomic, staged and adaptive
aerial builders receive the same immutable capability. Existing default-true
callers preserve their previous behavior.

## GPU Evidence

`tools/orbital-geometry-gpu.mjs` executed the actual shared manifest's opaque
trace closure on NVIDIA/Dawn D3D12, six dispatches, no stub intersections.
Retained artifacts: `docs/evidence/orbital-geometry-absence-20261108/`.
Report SHA256: `6a5840f8fd6b4706b278c691564d6d71a7dec95ed5aa2bc7a92d21f4e4bd0551`.

- At the orbital center, enabled geometry hits at124.6800003m; absent misses.
- Planet hit remains exactly100m with identical normal/material flags.
- Absence reveals the real ordinary opaque sphere at995m, correct sphere ID0.
- Validation/compilation diagnostics and uncaptured errors are empty; resources
  are disposed. The guarded process exited0 after2.21s within6GiB/120s limits.

The first fixture attempt failed BEFORE GPU creation because the manifest
prunes unused `traceOpaqueSceneEx`; the corrected fixture calls the retained
canonical `traceOpaqueSceneResult(...).hit`. No production trace was replaced.

`tests/orbital-geometry-absence.test.mjs` checks exact default bytes, branch-only
removal and all pass/transport routes. `orbital-topology-admission.test.mjs`
executes actual pre-publication guards, including malformed/missing flags,
legacy callers and independent water/world failures. The evidence test pins
all binary inputs/modules/results and regenerates both canonical variants.
Historical optics receipts keep their original hashes: only the reviewed
default-byte-preserving JS wrapper/manifest wiring is reversed for replay.

## Limits And Next Gates

Final full `npm test`:5,351 passed,38 skipped,0 failed in114.95s. Initial runs
exposed old VM fixtures lacking the new lexical capability and exact historical
JS snapshot comparisons. Fixtures now declare legacy true; pinned reversible
historical wiring adapters preserve every original source/output hash. These
checks are not relabeled as execution of the new absence variant.
Independent bounded read-only integration review found no actionable
correctness issues; this is not additional runtime acceptance. Retained
evidence is marked `-text` so Git cannot change authenticated line endings.
The first commit's index still held normalized source snapshots staged before
that attribute was added. Explicit `git add --renormalize` restored original
artifact bytes in the follow-up; every staged artifact was then read back with
`git show :path` and checked against the unchanged report pins before commit.

Assembly check `node native/tools/validate-pro-passes.mjs` passes; offline native
`cargo check --manifest-path native/Cargo.toml --bin gl-native` passes in13.33s
(existing warnings). This validates generated default WGSL through Naga, not
native execution of the new absence variant.

`npm run build` passes in152.7s. Existing HTTPS4173 serves the forest page with
`<base href="/">`; resolving its script URLs through that base yields200 and
exact on-disk bytes with ordinary TLS verification:

- app.16a36e92d1.js:1,868,204B,
  SHA256 `16a36e92d1033a7c17d89491a1075911be7406da2927e279c5844c476a522962`.
- character.2f8d638c84.js:1,251,289B,
  SHA256 `2f8d638c846f66e4851b35c8d4bb008b620b9f865abe5d63aa6a3a7435daf879`.

An initial manual request incorrectly appended the app script to `/ground/`
instead of honoring the existing base and got404. This was a QA request error,
not a server defect; no server/router changes were made.

This proves the capability and fixes a source-confirmed browser admission
error; it is NOT ordinary browser image/console/FPS acceptance or a measured
performance improvement. Browser Use is unavailable; no policy bypass was used.
Native callers still default to orbital geometry enabled: no new native
absence profile or complete frontend parity is claimed. No production
publication is implied. Full goal and strong-defocus optical issues remain open.

Subsequent native Forest activation and actual Vulkan parity are recorded in
`docs/native-forest-absence-2026-11-08.md`; other native profiles remain legacy.

The forest fog remains path-integrated smooth local extinction, not a
camera-position overlay. Its edge gets clearer gradually while an outside
camera looking through the forest still sees fog. See
`docs/local-fog-relief-deadline-2026-11-08.md` and the later forest runtime docs.
Physically lit multiple-scattering fog and complete tree secondary transport
remain separate missing quality gates.
