# Correlated Aperture Visibility

## Why The Existing Layer Merge Is Insufficient

The split gather reduces all near sources into one premultiplied RGBA sum,
discarding source depth and aperture visibility. Compositing that sum over a
peeled background double-counts noncharacter near surfaces. A character-only
layer avoids that duplication but still paints over closer floor/rigid edges.
Comparing only receiver depth is insufficient for partially covered apertures.

`shaders/webgpu/aperture-visibility-coverage.mjs` adds a small shared count-only
reducer of actual canonical primary visibility: character, noncharacter,
invalid and total samples. The primary shader, not the reducer, decides the
frontmost surface separately for every lens ray. Reset ignores old history;
malformed or saturated history yields an explicit -1 marker. The host must
provide separate input/output textures and immutable per-sample uniforms.
This reference requires positive opaque-hit depths. Canonical sky/miss depth
(-1) currently counts as invalid; world/orbit sky integration is not admitted.

This is a physical visibility reference, not a color compositor or a runtime
activation. Counts alone discard which aperture samples saw each surface;
they cannot condition source radiance correctly. Keep per-sample correlation
when implementing the eventual color estimator. The correct mask does not
justify multiplying an unrelated blurred character color over background.

## Actual GPU Evidence

`tools/aperture-visibility-coverage-gpu.mjs` reuses the canonical full posed
Lab scene, complete BVH, camera and shared physical aperture sequence. It
executes 64 primary-only samples and coverage reductions in one command buffer.
There are no repeated reflection, glossy or Direct shading passes per sample.
The host first prepares the genuine sharp scene once. Current pose frame64,
512x320, aperture .3m, focus4m, explicit20-degree downward witness camera.

RTX3060Ti/D3D12: 707182 character-ray hits, 8960 fractionally covered pixels,
zero invalid primary depths and zero validation/device errors. All 655360
final count components agree exactly with a CPU reduction of raw readbacks.
Zero-lens count classification matches the center material bit-for-bit.
A 65th sample is rejected at every pixel. Resource owners drain to zero.

Sibling `dof-hidden-character-20261108` has exactly the same uniform and center
material. Among 2560 retained grid probes per sample, there are:

- 22 cases where a central character pixel sees a nearer noncharacter surface
  through a displaced lens (depth at least .01m closer).
- 1104 cases where a central character pixel reveals a farther noncharacter
  surface (at least .01m farther).
- 1016 cases where a central noncharacter pixel sees the displaced character.

This is a real depth-order counterexample to naive character-over-background,
not a synthetic scene or proof of the exact identity of each noncharacter hit.

## Reproduction And Cost Limits

Run `node --test tests/aperture-visibility-coverage*.test.mjs`.
The producer exports `run([absoluteDawnModule, absoluteFreshOutput])`; execute
only within the established serialized 6GiB/120s/4GiB-free job guard.
Retained artifacts: `docs/evidence/aperture-visibility-coverage-20261108`.
`report.json` pins raw/stored hashes. All material flags are retained; depth and
stored lens are retained only at grid x=4+8k,y=4+8k. Full depth validity was
asserted live, not independently archived at every pixel. No full geometry
reconstruction claim follows from this compact receipt (~1.98MB stored).
Five reducer CPU/source tests and six authenticated retained-evidence tests pass.
Full Node suite passes with zero failures (107.85 seconds).
The new WGSL compiled and executed through Dawn; ordinary assembly also passes,
but the reducer is not registered in the native scheduler or active shader bank.

The initial full-field geometry retention was ~84.6MB, mostly random lens data;
the second run changes archival policy, not rendering or a claimed optimization.
In the compact run, all64 primary+coverage intervals sum114.884608ms; warm8
even median is .524288ms/sample. Texture copies occur outside the intervals.
These are not total frame time, stable clock-controlled A/B/A or game FPS.
64 physical samples each game frame would exceed the target budget; do not
activate this reference as the default effect. No quality/performance/ordinary
acceptance flags are set. Native execution and actual colored DOF remain open.

## Next Integration Gate

Use this visibility reference to reject wrong source ordering in a fast colored
reconstruction. Preserve correlated visible radiance, hidden surfaces, projected
support halos, focus and source energy. Qualify overlapping spheres as well as
character/foreground surfaces before ordinary activation. Existing near/far
RGBA layers are not enough to claim those gates; public code remains unchanged.
