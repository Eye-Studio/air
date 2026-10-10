# Full-mesh CPU BVH fused leaf publication (2026-10-10)

## Latest Alias Guard

361804be74c837a89bb59a70a2b65c72d23f28fe is now published and verified.
Clean local normal Lake front/above/lower images accepted with all groups,
outward opaque character/black visor/errors[]. Safe non-force main push,
Actions38037985619 SUCCESS and independent trusted HTTPS byte check PASS.
SAME IAB18 actual public appafe5f1f366/characterc320362b97 ordinary Lake,
all groups ready08:37:59Z, Jolt terrain active/waits0/errors[]. FOV55,
1280x720output/640x360internal,Pro/reflections/analytic shadows/DOFoff.
Public front GPU13.43/p9513.89ms,CPU9.30/p959.80,packet4.30/p954.70,
present14.40/p9515.21ms. Source/packet reduction is not a causal full-frame
A/B or M4/100Hz/native acceptance. Water still noisy/banded.
Witness main .air-agents/evidence/cpu-refit-fused-20261010/
public-361-lake-front-full.png/txt; fullmain4397PASS/0FAIL/46SKIP.
Delivery details docs/performance-release-delivery-2026-10-10.md, Latest section.

Before publication, coordinator reproduced UV/output aliasing regression in
155ac6e (first packet mismatch at word355). That candidate was NOT published.
Current engine/character/shadow-bvh.mjs selects deferred leaf storage once when
uvs.buffer===data.buffer; triangle stores and sequential UV reads retain their
original alias semantics. Copy all six bounds per leaf after packing, then
reduce internal nodes. Separate UV inputs keep direct stores and no extra pass.

Aliased storage is lazy and retained per packet:32*nodeCount bytes (6067168bytes
on94800triangles; approximately8MiB at maximum). Normal game buffers do not
allocate it. Net scratch savings quoted below apply before alias use, not a
memory guarantee for callers deliberately overlapping input/output.

14frozen-oracle host tests PASS, including four alias offsets0/8/16/232,
repeated alias frames then separate UVs, sparse references into triangle storage.
Coordinator executed the failing old candidate before repair; no weakened
tolerance. Independent Codex Jason01a124d7-e246-7083-952c-36987e72db61 found no
correctness issues,14testsPASS, and reported646offset cases/2584byte-identical
frames/646paired aliased-NaN rejections; closed/no edits. This is source/host
review evidence, not GPU execution. Release850PASS/0FAIL/0SKIP; main focused
CPU/owned GPU-plan28PASS. Earlier counts and clean155runtime below are historical.

Current full authored Node A/B after guard:4.860->4.371ms/p956.656->5.735,
10.06%CPU-only reduction;15167960words match original AND archived pose packets.
Actual paired browser bind A/B:4.5->4.0ms/p955.1->4.7 (11.11%);errors[].
Evidence browser-alias-guard-ab.json/png in the same evidence directory;
release .air-agents/cpu-refit-alias-guard-paired-20261010.json.

Clean155ac6e was actually loaded/all transport groups ready:front/above/below
outward/opaque/black visor/errors[], fullfrontGPU13.43/CPU9.30/packet4.20ms.
Witnesses clean-lake-{front,above,below}-full.png/front-full.txt. This proves
the earlier normal-game candidate, not the guard's new clean bundle or public
delivery; reload and verify the newly committed candidate before publication.

## Method And Invariants

Production source: engine/character/shadow-bvh.mjs.
During triangle packing, write the six padded f32 leaf bounds directly to
triangleLeafOff[t] in the final packet. Cache internal node offsets once,
then reduce only those offsets in reverse preorder. Children precede parents
in this reduction; left=b+8 and right=rightOff[b>>3] retain the original tree.
No mesh decimation, capsule shadows, sample reduction, UV caching or change
to transform/triangle arithmetic, bound padding, escape links or GPU packet ABI.
All input/UV/model/overflow validation still completes before published writes.

Frozen independent original: tools/fixtures/character-shadow-bvh-d4c8d8a.mjs;
normalized-LF SHA256921579c2cbb55fc375b9904f85a9e6b10602fb5f7bace832e91edb1ef8c7e280.
Tests pin that file rather than depending on local Git history or generating
an oracle from the candidate. Main preserves its additional ownedTopology
snapshot/leafTri for the opt-in GPU-plan contract; the release does not acquire
that unpublished API. The hot refit math is identical in both trees.

Leaf scratch removed:94800*24=2275200bytes. In the release, replacement
triangle/internal offset maps equal the removed leafTri allocation, so this is
also net typed-array savings. Main retains owned leafTri: its net saving is
16*94800+4=1516804bytes. Packet/upload remains12134368bytes, NOT eliminated.

## Reproduction And Evidence

- node --test tests/character-cpu-refit.test.mjs:10PASS. Complete raw packet
  identity including signed zeros for1/2/3/17/129/257/4097shared-vertex triangles,
  repeated model/pose/UV mutation, owned index snapshot, collapse/reflection
  transforms, rejection/recovery and exposed metadata/padding mutation.
- Main focused CPU/owned GPU-plan checks:24PASS. Main full suite:4438tests,
  4385PASS/7FAIL/46SKIP.
  Failures in tests/glass-webgpu-dispatch.test.mjs(6) and
  tests/lake-qa.test.mjs(1), outside this edit scope; not diagnosed/waived as green.
- Release final suite846PASS/0FAIL/0SKIP.11shader assembly paths PASS, not GPU
  compilation evidence by itself.
- node tools/character-cpu-refit-benchmark.mjs assets/character/baked-v5
  <authored-pose-fixture.json>:240paired samples after60warmups, alternating
  original/candidate order. Actual94800triangle/189599node idle, running, jumping,
  repeated idle and rotated-running poses all match original and independently
  archived expected packets:15167960raw words checked. Latest Node median
  4.861->4.327ms, p956.341->5.666ms (10.98%median CPU-only reduction).
- Browser tools/character-cpu-refit-benchmark.html uses actual65691vertices/
  94800triangles from assets/character/baked-v5, unchanged bind pose. Same-tab
  actual240paired samples:4.4->3.9ms, p954.7->4.2ms, complete3033592word
  packet equality. Earlier paired run4.4->3.8ms; do not quote that as game FPS.
- Cursor cpu-refit-fused-leaves-20261010-v1-2655b4a2 completed100.004s/exit0,
  no edits/scope violations; independent three-file review found no actionable
  defects and ran the then9tests. Added exposed-data test is coordinator-tested.
  Source review is not broad graphical acceptance.

Actual ordinary local Lake via existing IAB18/4188, not QA/GPU-refit:
dirty d4c8d8a preview app8192cb5c7d/character06df016d6e, FOV55, mono third-person,
Pro/analytic shadows/reflections ON, DOFoff, pixelScale2/upscaler1,1280x720/
640x360. ALL transport groups ready; Jolt geographic terrain active/waits0.
Front/above/below screenshots show outward opaque anatomy and black visor;
console errors[]. Full front GPU12.45/p9512.72ms, CPU9.20/p959.81ms,
packet4.30/p954.50ms, present13.40/p9514.20ms. Lower viewGPU7.93ms is a
different workload, not a causal improvement. Random/date/view differ from the
public baseline, so public14.68ms versus this12.45ms is NOT matched A/B.

Coordinator evidence: .air-agents/evidence/cpu-refit-fused-20261010/
browser-ab.json/png and lake-{front,above,below}-full.png/front-full.txt.
Release Node report: .air-agents/cpu-refit-authored-paired-20261010.json.
Main suite log: .air-agents/cpu-refit-main-suite-20261010.txt.

## Delivery And Open Limits

Public remains verified6a88b61 until an actual new deployment is recorded.
This candidate does not claim a new public release, M4/100Hz capacity, GPU
transport acceleration, lower upload cost, complete water/underwater/storm
quality or native parity. Lake water remains noisy/banded. Shared numerical
packet identity is stronger than a silhouette approximation, but not arbitrary
geometry proof. Keep quality and full goal gates; next measured bottlenecks
are direct/specular transport and remaining full-mesh upload/preparation.
