# Point View Prefix And Source-Derived Brackets

Successor to `primary-point-root-2026-11-03.md`. Previous turn PROGRESS: actual
source/GPU directions identified seed approximation and a bounded local refiner.
This turn removes dependence on an arbitrary seed-centred4m bracket for the
captured view. No ordinary renderer admission or deployment is claimed.

## Preparation-Only Model

`engine/terrain/point-source-bounds.mjs` prepares immutable Float64 metadata
over bilinear CELLS. Each8x8-cell block retains height range and signed x/y
partials from BOTH relevant edge pairs. Derivative subtraction widens outward
one f64 step. Queries include whole overlapped blocks and never resample heights
or scan original source nodes. Metadata budget is checked before allocation.
The513x513 actual field needs196608B. Caller/result mutation cannot change it.
Independent Codex Zeno implemented this module and6tests; completed/closed.

`engine/terrain/point-frame-segment.mjs` now shares its interval algebra between
the unchanged scalar API and a ray-bundle API. Direction components are intervals;
each represents a fixed direction while differentiation is with respect to t.
Existing outward arithmetic and heuristic8ULP sqrt/atan widening remain: this
is NOT a formal libm or WGSL-f32 error certificate.

`engine/terrain/point-view-qualification.mjs` encloses continuous camera rays
for pixel rectangles. It checks orthogonal normalized basis, mono/AA0 inputs,
then prepares a bounded quadtree of ray bundles. Each leaf must remain entirely
within weight=1 point support for the complete prefix; combined radial and
bilinear-height derivative must be strictly negative. Source min-height shells
bound the prefix end, with positive initial field and near-self-hit exclusion.
Unsupported/composed sources, upward/uncertain cones, blend boundaries, excessive
distance/work and nondecreasing intervals stay explicit fallback leaves.

Actual23/0/4000m view: root rectangle conservatively fails support enclosure;
four children qualify ALL440492pixel centres in5inspections. Their field
derivative upper bounds are -0.648389,-0.674662,-0.639042,-0.674354. Prefix ends
5152.85..5300.48m; block visits760/546/817/574. This encloses the continuous
stored-frame model for every direction in each bundle, not merely256samples.
The constructor currently builds its index for that owner. A per-generation
source owner with cheap per-view updates is STILL required before runtime use;
do not rebuild/scansample this index every animation frame.

## Actual GPU Coverage

`tools/point-view-qualification-fixture.mjs` copies exact captured uniforms,
reuses the production camera-ray function, and packs bundle limits outward to
f32. One small headless kernel checks EVERY actual GPU primary direction at
788x559. Per-workgroup counters avoid huge per-pixel readback; barriers are
unconditional and the last partial group has an exact expected count.

Actual RTX3060Ti/NVIDIA617.42 Vulkan report:6883completed workgroups,
440492counted,0violations,0unmatched. Completed omitted-leaf control still has
6883markers and nativePASS, but110320unmatched pixels; the verifier rejects it.
Descriptor/code/uniform identities and group counts are checked, not only a
marker. This proves actual ray containment for THIS device/view/AA phase, NOT
GPU point-projection/field derivative arithmetic or native game/browser parity.

## Source Height Bracket

`shaders/webgpu/point-view-root.mjs` is a shared, currently UNREFERENCED ordinary
runtime helper. Given independently qualified source/view coverage, it derives
outside/inside shells from the actual v3 point source height envelope and uses
the bounded4step refiner. It does not use the mesh seed to choose its bracket.
UNKNOWN on bad signs/width/convergence must fall back to canonical transport.
The refiner now has a bounded integer maxBracketMeters option (1..128); its
default32 source is unchanged, preserving the earlier diagnostic fixtures.

First root fixture used absolute radius+height shells. Although the256results
were good, that construction can round away sub-metre padding when adding to
the planet radius. It is retained under `root/`, NOT the accepted method.
The `root-height-v2/` helper keeps `(cameraHeight-height)` separate in the
quadratic c term; q/c small-root evaluation remains stable. It never forms
radius+sourceHeight before subtracting. The resulting source brackets span
28.5349..32.7900m, rather than the old arbitrary8m bracket.

Actual256GPU root diagnostics with exact captured source/camera: all complete,
outside/inside signs valid, maximum refined-vs-continuous distance0.001412550m.
Canonical model/replay differences remain as in the prior receipt. The model
prefix proof + actual ray containment is stronger than the old sample-only
qualification, but GPU field-rounding, masks/local terrain competition and
generation/view publication are STILL separate acceptance obligations.

## Evidence And Next

Tracked under `docs/evidence/point-view-qualification-2026-11-03/`: full plans,
descriptors/receipts, small uniform/query inputs, raw reports and analyses for
positive/omitted/rootv1/root-height-v2. Logical relief input is regenerated from
the prior pinned source archive, not duplicated. Commands use NEW directories:

```text
node tools/point-view-qualification-fixture.mjs generate <new-dir>
gpu-buffer-fixture.exe <new-dir>/fixture.json <new-dir>/report.json
node tools/point-view-qualification-fixture.mjs verify <new-dir> <new-dir>/report.json
```

Use generate-root/verify-root for the height-shell query; generate-omitted/
verify-omitted for expected rejection. The helper is not a pixel/frame-time
benchmark. Observed preparation timings are not foreground CPU/FPS gates.
17focused tests PASS; full3840/3808PASS32skip0fail43.800s with explicit Naga.
No production build, runtime import, source acquisition, new browser/server/
native game/window, default change or public deploy. Original goal ACTIVE.

NEXT implement per-generation index ownership + source/frame/view publication
and AA-phase enclosure (current planner intentionally accepts ONLY monoAA0),
then private integration preserving local terrain/masks/UNKNOWN fallback. Use
the shared root helper rather than replaying the old seed-depth experiment.
Close actual changed-method whole-frame cost, motion and source-boundary gates
before default/public promotion. Do not repeat unchanged all-pixel direction or
local-root diagnostics as another purported performance improvement.
