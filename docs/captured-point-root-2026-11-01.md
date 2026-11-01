# Captured Secondary Terrain Roots

## Material Delta

The earlier point-root qualification used 89 authored Everest raster rays.
This gate instead uses ALL 3418 gravity-surface Expand rays from authenticated
game frame75, including their original nonzero reflected origins and directions.
It is not another local-DDA-first mask optimization: that method is already
CLOSED by `docs/local-terrain-cover-2026-10-29.md` and was not rerun.

`tools/diagnose-captured-spherical-prefix.mjs` accepts only decoded capture SHA
`e5cad61f1004bc78052405d35316d7f8c435c53460d0775205e79b3d53c49820` before any
offset read. It verifies selected nested section hashes and uses captured
manifest member offsets. No dependency on an untracked worker's codec exists.
Captured ray records are not synthetic cameras or Sun rays.

Two distinct CPU models are deliberately reported separately:

- `spherical-source-gradient.mjs` scans every bilinear cell of an aligned source
  rectangle for absolute height partials. `spherical-prefix-diagnostic.mjs`
  bounds the whole inward prefix, including interior latitude extrema. Its
  conditional position-to-root bound is NOT a GPU or composed-field certificate.
- The existing `point-root-qualification.mjs` uses the ACTUAL stored point frame
  and rationalized altitude expression. On the fixed prospective interval
  `[.01, capturedHit.t+4]`, bracket `[max(.01,capturedHit.t-4),capturedHit.t+4]`,
  3405 rays qualify as continuous-model candidates; 13 are nonmonotone fallback.
  At most15 source cells are inspected per qualified ray. These CPU scans must
  never be inserted into a per-pixel render path.

The reconstructed ideal spherical model qualifies only2771 rays; its conditional
0.1m correspondence bound can expand to141.403m root distance near grazing.
It is NOT an alternative authority or permission to accept all2771 mesh hits.

## Actual GPU Observation

`tools/captured-point-root-fixture.mjs` reuses the prior canonical diagnostic
kernel/HTML with an explicit origin per query. Its default authored-camera
shader remains byte-identical SHA
`c048be2798f9ee4c3fc040e3bced17d4ee25333d5f33d7839fe039477405ad40`.
The captured-origin variant hashes
`215294d1c1412f9a0ad2d7cffdd542112f188247f67dd3d3f6c0f4d4f403d0f8`.
ALL34 reachable canonical function bodies match the captured Solar source
exactly. Four helper replacements are explicitly checked for captured Earth
radius6371000, camera position0, body center and camera height. No local terrain,
masking or nearest-object competition is claimed by this component closure.

The SAME existing Chrome tab, retired to Menu beforehand, ran all3418 queries:

| Observation | Result |
| --- | --- |
| Pipeline creation, one uncontrolled observation | 8362.8ms |
| Numeric output / omitted dispatch poison | 41016finite words /41016NaN words |
| Continuous-model candidates | 3405 |
| Candidate GPU bracket-sign failures / canonical misses | 0 /0 |
| Maximum CPU/GPU refined-distance difference | .007130385m |
| Maximum canonical-vs-refined distance difference | 4.766899109m |
| Captured GPU validation errors | 0 |

Worst retained record index9084: captured whole-scene hit70.316635m,
global canonical return65.611000m, GPU refined zero70.377899m. This is compatible
with the old field-tolerance band amplified by a grazing ray; it does NOT prove
that the old whole-body renderer chose the65.611m result, because explicit patch
masking/competition is excluded. Do not conflate geometric-zero improvement,
bitwise legacy equality, a performance regression cause or game-frame speedup.

Independent Codex review found (and tests now catch) two real defects in this
new diagnostic: equivalent rays scaled by1e-200 could lose an interior latitude
extremum through coefficient underflow; normalizing the segment to[0,1] fixes
it. The GPU analyzer accepted refinement outside its submitted bracket; it now
rejects that impossible output. Marker, hash, poison, source and finite-output
controls remain required. CLI analysis rebuilds from authenticated capture and
rejects a changed executed fixture. The actual GPU inputs/shader did not change
after these analyzer checks; final analyzer reprocessed the retained readback.

## Evidence And Reproduction

`docs/evidence/captured-point-root-2026-11-01/` retains the executed fixture,
shader, rays/settings, raw GPU readback, CPU report and final analysis. The large
relief packet is reconstructed from the original pinned capture and checked by
the fixture descriptor; no second12MB copy is needed. Local screenshot is
`outputs/solar-witness-2026-11-01/captured-point-root-gpu.png` in the main tree.

```text
node tools/captured-point-root-fixture.mjs stage <frame75.airatm.gz> <served-dir>
node tools/captured-point-root-fixture.mjs analyze <gpu.json> <fixture.json> <frame75.airatm.gz>
node --test tests/captured-point-root*.test.mjs tests/spherical-prefix*.test.mjs tests/spherical-source-gradient.test.mjs
```

The optional actual-capture test uses `AIR_CAPTURE_FRAME75`; it was executed
explicitly with4PASS/no skips. Focused final suite20tests/19PASS/1optional skip.
Assembly/name validation PASS. Final bounded full suite3032tests:
3004PASS/28skip/0fail/85.690s. An earlier broad run loaded the analyzer before
the review fix and reproduced its missing-bracket-guard failure; it was not
waived. Final fresh run above includes the repaired regression test. No npm
release build/native runtime execution is claimed for this tools-only change.
The browser finally returned to the ordinary local game menu, with the
diagnostic device and buffers destroyed. No new tab/server/native window.

## Decision

Completed actual-captured-ray component gate. No unchanged3418-ray rerun.
NO ordinary/default/native/public promotion or game FPS gain is established.
Existing public revision1b5f3774 remains unchanged. Next work must establish
guarded secondary geometry/seed coverage, explicit patch ownership and normal/
material behavior on the real scene, then measure total frame cost including
fallback. Near-tangent rays and the13 nonmonotone records must retain canonical
fallback, not be admitted by ideal-source geometry or loosened error thresholds.
