# Relief LOD Model And Local Residuals

Status: candidate branch `codex/relief-lod-pyramid-20261104`, not main/runtime
admission. Public/normal LAN remain the verified faa980 character-demand release.
This is the first multiresolution field representation, not another exact-root
traversal attempt. Do not reopen the closed hierarchy/cooperative/root trials.

## Actual Demand Gap

Independent source audit traced actor residency in `planet-relief-stream.mjs`
and `relief-residency.mjs`: it follows geographic cells and protects contact
detail, not projected geometric error. `relief-camera-residency.mjs` admits
point detail through30m/px, retains it through36m/px, or uses50km without a
footprint. Those are availability heuristics, not approximation certificates.
`fine-relief.mjs` builds602-square ETOPO windows; point regions are513-square.
`relief-interests.mjs` composes camera and actor fields. Atomic RHI bank admission
uses schema/capability/clouds, not certified error or distance.

Primary and reflected rays reach the same scene geometry. Solar, directional
shadows and atmosphere use distance-only body queries, which still query fine
support. Point support rejection and directional bounds do not coarsen a field.
The camera's centre-ray footprint cannot authorize all secondary rays. The main
Earth GPU issue is therefore not solved by the earlier unused-actor CPU fix.

## Model

`engine/terrain/relief-lod-pyramid.mjs` is platform-neutral and has no import-time
IO, DOM, GPU or timers. It accepts finite Float32 metre heights, dimensions2..1025,
and1..16levels. Each level halves cell count approximately, retains normalized
endpoints and samples the ORIGINAL field, not the previously rounded level.
Stored coarse heights are Float32; comparisons use those rounded stored values.

Both original and coarse models are piecewise bilinear. Their difference is
bilinear on every cell of the overlay of BOTH knot grids. Along an edge it is
linear; the extrema of its absolute value over a rectangle occur at corners.
Evaluating the complete overlay therefore bounds the continuous mathematical
bilinear model, not just the sampled original vertices. Nonnested even dimensions
such as602 require coarse knots too; a deterministic test demonstrates that
source-knots-only checking underestimates the error.

Global/boundary errors use cumulative maxima relative to the original. Local
cell bounds compare each coarse cell directly to the original; they are NOT
assumed monotone across different partitions. An overlay knot on an edge belongs
to both closed incident cells. A small scaled-coordinate guard conservatively
includes both; separate tests enumerate each closed cell without reproducing
that incident-index algorithm. A guard of128*EPS*maxDimension*max(1,absHeight)
allows for F64 arithmetic. It is engineering roundoff protection, not a formal
interval proof or a WGSL-f32/world-coordinate certificate.

Authoritative arrays stay private. Frozen levels expose defensive Float32 height
and Float64 per-cell-error snapshots; mutating an input or snapshot cannot stale
the internal sample/bound pair. The tool writes explicit little-endian F32
heights and F64 cell bounds, with hashes and original source identities.

## Actual Dataset Evidence

```text
node --test tests/relief-lod-pyramid.test.mjs
node tools/relief-lod-fixture.mjs --x=37 --y=8 --out=<new absolute directory>
```

The fixture validates the pinned ETOPO manifest and four tile hashes, decodes
the real global parent, then uses actual `createFineRelief` including its halo
checks. It extracts the602x602 height field from that production packet rather
than inventing terrain. No source, cache, collision or render packet is modified.
Outputs require a NEW directory, reject linked parents and never overwrite files.

Initial global-only generation took100.8001ms. Local-cell generation took
109.8064ms for11levels through2x2. These are offline CPU builder times, excluding
source IO/serialization; NOT per-frame costs or GPU/FPS savings. Level1 is302x302:
global maximum771.307647m, local-cell median33.372759m, p95300.899569m, with flat
cells at the roundoff guard. This demonstrates why one worst-case bound for the
entire ten-degree region would prevent useful local LOD. Coarsest global bound
is4902.565785m: it must not be enabled merely because it has fewer samples.

Retained reports/source hashes/coarse fields/local error arrays:
`docs/evidence/relief-lod-pyramid-alps-cells-20261104/`. The first global-only
report is retained separately, not silently replaced. Eleven focused tests pass:
planes/saddles, narrow peaks, nonnested coarse-knot counterexample, dense probes,
original-relative versus recursive resampling, limits, per-cell closed edges,
flat remote cells, ownership mutation and invalid input. Source checks pass.
No new full application build or GPU compile was run for this unimported module.

## Required Before Runtime Admission

- Bind serialized fields/bounds to source generations and the actual sampler ABI.
- Derive conservative view-region depth/projection bounds, not centre-ray hints.
- Account for normalized-to-geographic mapping, poles/seams, blending and WGSL-f32
  arithmetic. Preserve exact contact/actor physics independently of render LOD.
- Require subpixel displacement admission, normal/BRDF filtering and seam/morph
  handling; invalidate temporal correspondence appropriately on representation change.
- Propagate valid reflection footprints. Keep uncertain grazing/first-root/object
  competition and unsupported secondary visibility on canonical detail.
- For Solar/visibility, prove blocked/unblocked agreement with error envelopes or
  retain exact detail; a small camera silhouette does not justify shadow changes.
- Measure matched whole-Earth GPU cost, fallback frequency, HDR/motion quality and
  startup on actual adapters before default/public promotion. The builder alone
  proves none of those gates.

The output format is explicitly experimental. Production assets should acquire
a reviewed immutable namespace once runtime admission is ready; these evidence
files are not a replacement for the user's permanent geographic asset packs.
