# RHI-owned uploaded content identity

Amortization safety prerequisite, not activation of temporal history.
rhi/webgpu-scene-buffers.js now exposes opt-in enableContentTracking,
getContentIdentity and status. Disabled path performs original uploads with
no content snapshots/comparison. Enabled path privately compares exact packed
bytes for spheres, boxes, line lights, legacy character prefix, CPUshadowBVH
and water. Same-object mutation and signed-zero differences are detected.
Identical repeated uploads keep the same immutable generation object.

Changed content invalidates BEFORE upload. Identical throwing uploads also
invalidate and discard cached bytes; failed setScene cannot publish readiness.
Terrain/relief writes and active relief transaction commit/rollback invalidate
independently. Initial snapshots require a later successful setScene. Private
copy budget defaults32MiB, maximum64MiB; overflow fails closed. Copy cost and
CPU frame-time overhead have not been profiled. Default remains disabled.

GPU character plans refuse identity for that frame. Escaping the refit output
buffer permanently refuses identity for this scene-buffer owner, because future
external GPU writes cannot be observed. CPU-only recovery after a GPU-plan
frame is permitted only as a content subkey: inactive tails are not a promise
of equality. Uniform counts/source projection remain a SEPARATE required gate.

Sixteen focused tests pass: scene-content-identity, empty-character-upload,
scene-geometry-epochs. They include unchanged/mutated objects, every primitive
family, CPU BVH, unchanged/changed throwing upload retry, partial terrain atlas
failure, budget/disposal and unsupported GPU producers. Independent Popper
review found no concrete stale-stamp/retry/budget defect in this scope.

Not complete history identity: arbitrary direct queue writes through exposed
handles, material/texture mutations, external primary/depth producers, source
banks, view/layout/actual uniforms, submission fences and dynamic media require
their own admitted ownership. This first milestone did not wire history;
scene-content-history-key-2026-11-14.md records the later opt-in RHI subkey
integration and producer exclusions. The content stamp alone still cannot make
reuse safe. No shaders/defaults/production or GPU/performance claim follows.
