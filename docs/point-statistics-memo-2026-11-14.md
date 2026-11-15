# Invocation-Local Point Statistics Memo

## Final Full-RHI Decision: REJECTED

The complete 12-state trial has now executed. HDR/display comparisons are
exact, but whole-frame cost fails: Sun 0 horizon 214.564864 -> 234.160128 ms.
Candidate remains OFF. Earlier open-frame statements below are historical.
See `point-statistics-memo-rhi-result-2026-11-15.md` for retained raw evidence,
replay, negative controls and scope. Do not rerun unchanged or relax gates.

## Actual Global-Relief Root Gate

Owned child5764/D3D12 completed0/12.444s, zero errors.432controlled rays per
invocation over the same real v4 packet: origins2km above sampled windows,
up/down/nearly tangent directions, canonical minT.01/maxT50000. The complete
unchanged intersectGlobalReliefDistance executes. Canonical/cached scalar roots
BYTEEXACT, as do independent invocations and repeated dispatch. Across two
invocations:288positive roots/576canonical miss sentinels;88memo hits/8fills per
invocation. Miss sentinel equality is NOT proof against iteration exhaustion.
The negative control replaces the returned root with zero and changes864words;
it is an output-control test, not a claim that changed slope must move a root.

Archive `evidence/point-statistics-memo-roots-gpu-20261115.zip`:11132405B,
SHA2561003dcd8313d4506aae51fdd0a71660e48476b459ab3ed76537f91675df903c1.
Replay rebuilds the ordered rays, checks raw inputs/outputs and regenerates all
four exact executed shaders.18focused+docs tests PASS. This closes this finite
global-relief root matrix only: composed explicit local patches/body roots,
full HDR/display frames, natural ray incidence, startup and whole-frame cost
remain OPEN. Candidate remains OFF; no acceleration or deployment claim.

## Actual v4 Descriptor-Switch Gate

Owned D3D12 child17588 completed0/1430.1ms, zero GPU errors. Captured real Rocket
v4 packet from rocket-ui-lighting-gpu-20261111,12886552B/two513-square fields.
144controlled queries per invocation alternate actor/actor/camera/camera/actor/
actor over24interior/edge windows. Canonical and cached results BYTEEXACT;
two invocations and repeated instrumented dispatch agree.72hits/72fills each.
Poisoned dx changes288result words; removing descriptor from the key changes
96words. Thus the test detects a real cross-descriptor alias, not just a textual
key check. No complete-root/frame/cost qualification follows.

Archive `evidence/point-statistics-memo-pair-gpu-20261115.zip`:11125293B,
SHA256d562c0a5882c0ff08a534534e9817978b17cd2575db7aa0a81337713b0c3585f.
Evidence replay validates the logical packet, regenerates the exact ordered
query stream, checks all captured bytes and alias-source mutation, and recomputes
readbacks.16focused tests including public docs PASS. No cost trial has run.
The prior v3-only limit below is superseded ONLY for this primitive stream;
natural atmosphere rays, moving frames, root equality and register cost stay OPEN.

## Actual GPU Mechanism Gate

RTX/Dawn D3D12 owned child18580 completed0 in1466.0ms total, no timeout or GPU
errors.1458 explicitly repeated real v3 queries per invocation, two invocations,
then repeated instrumented dispatch. Uninstrumented outputs match canonical
BYTE-FOR-BYTE; instrumented result lanes also match, both invocation streams
and the repeated dispatch match completely.1099hits/53fills per invocation;
306queries return before the memo. Poisoned cached dx changes2304result words,
all checked values finite. This is a nonvacuous local-query mechanism gate.

Archive `evidence/point-statistics-memo-gpu-20261114.zip`:10415666B,
SHA25624d0d22ade3b792ba2728c597f0203e804063f9110be569e689aa5f68b2ca46f.
The packer and three evidence tests independently check all input/source/output
hashes, regenerate four executed shaders and recompute readback results. Nine
focused tests PASS. Earlier not-executed paragraphs below describe preparation.

The actual fixture is v3 only, NOT executed v4 descriptor-switch coverage.
Artificial duplication and repeated directions cannot establish natural ray
hit rate. No roots/full HDR/display images/frame cost/driver cold-start gate
has passed. Pipeline API readiness340/127ms here is not portable compilation
proof or a performance gain. Candidate stays OFF; next real v4 switch and
complete ray/frame/cost gates remain required.

OFF research source transform: `tools/research/point-statistics-memo.mjs`.
No runtime registration, shader-bank setting, native export or default changed.

`globalReliefPointLocalTrace` reduces sixteen immutable height nodes to three
vec2 values (dx, dy, heights). Repeated calls in the same invocation can revisit
the same descriptor/top-left window. The candidate retains ONLY the last result,
keyed by vec3u(descriptor,first.x,first.y), in WGSL private invocation state.
Private valid starts false for each invocation; no temporal/history reuse.
On misses the original reduction executes byte-for-byte in its original order.
Reach/eligibility guards still precede the cache and every directional/blend/
ray-rate expression remains unchanged. No geometry, quadrature, tolerance,
iteration count, normal, masking, bound or sample-density changes.

Precondition: descriptor/node storage is immutable during an invocation. The
transform requires readonly globalRelief storage, unique authenticated function
body, valid selector ranges and collision-free private namespace. Canonical
function drift rejects; mutable storage rejects. Source has no new binding,
GPU allocation, global statistics trailer, dispatch or shared-memory barrier.
Logical memo state is six floats, three uints and one bool; physical register
allocation, spills and occupancy are unknown until measured.

This is distinct from the rejected six-MiB precomputed statistics trailer in
`actual-point-cost-2026-11-10.md`: that reads a global table on every query and
only supported v3. This memo computes on demand and reuses invocation-local
values, including descriptor-separated v4 calls. It is also not history or
parent-height cache, field approximation, projection fusion or cooperative work.

Three tests PASS/zero skips: original reduction and unaffected function bodies,
namespace/storage/drift/range failures, full selected point-pair atmosphere Naga.
These prove source admission/compilation only, NOT actual F32 GPU equality,
cache hit incidence, driver compilation time, final image or frame-cost gain.

The QA source factory `tools/helpers/point-statistics-memo-probe.mjs` now emits
an ordered stream probe:8F32 input words/query (position/descriptor and direction/
safe distance),8output words/query/invocation (actual vec3 result+valid lane,
then cumulative hit/miss counters). Each invocation owns a disjoint complete
stream output range. Planned execution dispatches two invocations and repeats
the dispatch to check reset; these are not yet executed controls. Canonical and
candidate instrumented/uninstrumented modules all pass Naga. Four tests total,
zero skips. No hit count or reset equivalence has been measured on GPU.
Counter-instrumented sources must never supply performance acceptance samples.

Owned executable `tools/point-statistics-memo-gpu.mjs <dawn module> <input dir>
<new output dir>` now prepares frame.bin/logical.bin/records.bin inputs, repeats
adjacent queries explicitly, writes raw inputs/WGSL/readbacks and executed helper
bytes with SHA256 receipts.90s owned-child deadline, <=64MiB field, <=4096queries,
two invocations and repeated instrumented dispatch. Poison fills prove writes;
altered cached dx must change finite output. Reader rejects unequal results,
non-reset state, absent hits/fills and vacuous negative control. Six focused
tests PASS including Naga; this executable has NOT run on GPU. Duplicated query
hits would prove mechanism use, not natural atmosphere-ray hit incidence. Initial
fixture may be v3 only; full v4 descriptor-switch/root/frame gates remain open.

Actual CPU preparation now completed using the retained real point-statistics
fixture:1458 queries after explicit pair duplication, v3 descriptor2695220,
11833716B field. Four generated modules20168/20776/20990/20796B all pass Naga,
including poisoned dx. Receipt: `evidence/point-statistics-memo-preparation-20261114.json`.
It retains source/input hashes; no GPU pipeline/dispatch occurred. The CLI's
explicit fourth argument `prepare` exits before importing Dawn or creating a
GPU device. This is not v4 execution, hit-incidence or cost evidence. Reader now
also rejects nonfinite/nonmonotone counters and >one lookup/query.

Next gate before runtime admission: instrument identical real query streams
outside timed runs to establish hits/misses; compare complete F32 field/bound/
reach outputs, ray roots and full HDR/display frames with negative controls.
Then paired complete-frame/startup tests, including actor/camera overlap, misses,
boundary cells and descriptor switching. Reject if extra private live state or
branches regress original cost gates. No production promotion from Naga alone.
