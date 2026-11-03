# Finite-Stagnation Exit: Real-Field Gate

## Decision

The old453ba0b20 two-line early MISS guard has NOT been installed in production.
The earlier36synthetic GPU cases removed4480calls, but the new actual-data
gate removes ZERO calls. Do not pay for another cold ordinary shader build of
this unchanged guard unless a live production-query stall is first witnessed.
This is not proof that no possible real ray can stall, nor a whole-frame cost
measurement or a universal correctness proof. The full performance goal is open.

## Actual Evidence

Two verified existing Copernicus GLO30 windows, 513x513 float32LE/1052676bytes:
Moscow7f8ce7073bbef2facb072c381578fd5c918261026263d629e4d5c4d33116447a;
Alps3ba151ea24fc682662c4afb92112403b8598c0642c43c47599c11c59036af515.
NOAA parent loader verifies the existing ETOPO overview/60s tiles independently.
No provider call/download/global asset cook/new server/native or new browser tab.
Same HTTPS4173/Chrome3/tab1570324723, actual WebGPU pipeline/readback.

`tools/relief-stagnation-real-source.mjs` takes the unchanged production root
and field factories. The paired root differs ONLY by the old guard/name. Both
call the same actual field helper with a thread-private integer call counter.
No mocked height function or alternate intersection formula. Actual RHI global
relief buffer owner uploads packets and point frames before dispatch. Source
tests preserve the canonical root/field bytes (apart from counter) and NagaPASS.

252rays per site/source: heights .02,.5,2,20,500,10000,200000m above local point
height, inclinations0,30,60,80,85,88,89,90,110degrees and four cardinal azimuths;
range .01..2000000m. All roots matched BIT-FOR-BIT, finite outputs, real hits and
misses, poisoned outputs overwritten. Three actual authorities per site:

| Site / Source | Rays | Hits / Misses | Original / Guard Field Calls | Saved |
| --- | ---: | ---: | ---: | ---: |
| Moscow overview | 252 | 100 / 152 | 17094 / 17094 | 0 |
| Moscow fine parent | 252 | 152 / 100 | 14842 / 14842 | 0 |
| Moscow point | 252 | 191 / 61 | 9340 / 9340 | 0 |
| Alps overview | 252 | 150 / 102 | 14338 / 14338 | 0 |
| Alps fine parent | 252 | 182 / 70 | 12761 / 12761 | 0 |
| Alps point | 252 | 196 / 56 | 7807 / 7807 | 0 |

Total1512rays/76182calls per variant/0saved/errors[]. Point detail changes178
Moscow and181Alps roots compared with their fine parents: this is not a vacuous
point-buffer or disabled-source test. Raw report/screenshot/inputs in
docs/evidence/relief-stagnation-real-2026-11-03.

The first runtime gate incorrectly expected the fine parent to be packetv2;
source inspection corrected this: the single fine atlas extends packetv1 with
descriptor9, while point isv3. v2 is not the label for every fine atlas. Current
gate explicitly checks fine-detail descriptor and point-vs-parent divergence.
The error history retains that OLD schema-check failure; final report.errors[]
belongs to the corrected successful run. No source/data failure was hidden.
The initial QA bundle target ES2020 rejected top-level await; QA module now
targets ES2022. Production target/build is unchanged. Staging validates/builds
everything before publishing files and refuses a nonempty output directory.

Reproduce from this research tree:
```text
node --test tests/relief-stagnation-real-source.test.mjs
node tools/stage-relief-stagnation-real.mjs <empty-private-https-directory> <existing-assets-root>
```
Set AIR_WGSL_VALIDATOR to the existing Naga CLI to include that source gate.
No ordinary gameplay FPS, image quality, native/cross-GPU or rendering fix is
claimed. Existing shader/root sources, budgets, resources and default selection
remain unchanged. Next identify the expensive actual Specular caller mix, not
rerun these completed rays, the old synthetic test or a cold guard-only scene.
