# Exact Sky-view Result Lifetime

Default-OFF diagnostic component, not a public FPS fix. It extends the existing
sky-view LUT owner; the rejected every-frame LUT policy is not globally enabled.
No shader equation, sample count, binding, texture format or approximation is
changed. Public/main and the accepted local game artifact remain unchanged.

## Implementation

`rhi/webgpu-sky-frame.js` keeps a submitted-result certificate per view-uniform
allocation. It compares exact packed f32 bits at indices4..6,40..43,46..48,
56..59,89 plus local/global terrain content identities. Metadata SkyFrame still
runs every frame. Camera basis, exposure, actor animation and raw time alone
are not dependencies of the angular atmosphere texture. A generated-closure
test checks actual field reads and storage/sampled resource dependencies for
both global-relief variants; new dependencies must extend invalidation.

`engine/terrain/gpu-packet.js` exposes immutable content identities separately
from existing upload statistics. Identical header uploads preserve identity;
changed f32 header bits, immutable patch/revision, membership/reorder and
enable/disable changes invalidate. Failed writes do not publish versions;
accepted early children of a partially failing collection still invalidate.
There is no full-height CPU mirror or change to the existing upload policy.

`rhi/webgpu-scene-buffers.js` tracks active global-relief writes, point frames,
commit and rollback. Candidate preparation alone leaves the active version.
The browser snapshots inputs after uniform packing and publishes validity only
after successful queue.submit. Abandoned/failed encoders and missing current
input certificates cannot establish validity. Any uncaptured GPU error poisons
reuse until this owner is destroyed, covering asynchronous submission rejection.
The device listener is removed on destroy. Separate stereo keys and original
same-frame slot-reuse guards remain intact.

## Executed Evidence

Codex Dewey implemented only terrain content versions/tests, then independently
reviewed coordinator host work. Its findings on async validation and incomplete
dependency regexes were corrected and tested. Worker closed. Cursor remains
behind the existing model-executor breaker; no paid retry was dispatched.

Final full development suite:2537PASS/1skip/2538total,
56.7s with Naga enabled. Final affected suite:32PASS. New code does not change
WGSL. Actual Chrome GPU gate tests the production owner against fresh texture
production:4608 exact components/15 GPU producer dispatches, unchanged inputs,
orientation/time exclusions, changed position/terrain/relief, abandoned encoder
and missing certificate. Errors0. Controlled shader output, not physical
atmosphere image quality, native execution or full-game performance.

Reproduce `tests/sky-view-cache-gpu.html` by serving it alongside an exact copy
of `rhi/webgpu-sky-frame.js` named sky-view-cache-owner.js. Evidence:
`docs/evidence/sky-view-cache-2026-10-29/gpu-result.txt` and screenshot. Unfiltered
console includes an earlier harness-only duplicate getMappedRange failure;
the final run uses a single mapped range and verifies its own error list.
The tested owner copy and production source share SHA256
EB1C073C1EE42EBCF25B613AE5669BCD80E51CB6D07B3BFE1BF48BDD9B155640.

## Important Limit

Ordinary simulation advances the Sun continuously: engine/hud.js uses UTC
milliseconds, and app.js recomputes sunDir from simulationDate. Those packed
physical inputs correctly invalidate exact reuse. Movement/rebasing also
invalidates. Thus a frozen QA cache hit is NOT evidence of an ordinary moving
world speedup, and does not by itself solve the rejected space-LUT overhead.
No near-equality Sun threshold or temporal approximation was silently added.
Do not spend another multi-minute game comparison on the false premise that
this exact cache will hit every ordinary frame. Adaptive real sky demand and
physical atmosphere scheduling remain the next performance work; public
promotion, full-scene FPS/cold-start and native parity remain open.

An independent origin/main95 audit also confirms that primary sky scattering
is NOT duplicated in the separate atmosphere pass: negative hit distances use
Direct sky; positive non-ring hits use surface aerial perspective. Do not
delete either path as alleged duplicate work.
