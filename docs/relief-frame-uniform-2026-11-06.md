# Actor Frame Uniform: Cost Rejected

Follow-up: docs/relief-root-context-2026-11-06.md identifies a SECOND actor
descriptor chain with27cyclic metadata sites,22frame words. The noncyclic
recognized subset below was never whole-resource hoisting proof. Actual
root-local source context is separately executed/cost rejected; do not retry it.

## Contract

This tools-only experiment isolates the actor's 128-byte PointHeightFrame from
the readonly relief field. It does not change sampling, ray origins, traversal,
terrain precision, optical integration or the ordinary rendering graph.

`tools/relief-frame-uniform-candidate.mjs` adds a 144-byte group0/binding19
uniform: u32 descriptor, twelve zero padding bytes, eight vec4f frame members.
The packet copies raw words descriptor+4 through descriptor+35 from the SAME
immutable field snapshot. Matching actor descriptors return that frame;
unmatched descriptors execute the original constructor unchanged. Header
validation and all other functions remain byte-identical. In particular,
globalReliefPointVector also reads height rows and must not be globally replaced.
The factory clones layouts and rejects source/ABI/collision drift.

Packing accepts bounded nonshared v3/v4 field bytes and a complete forty-word
actor descriptor. Actual execution below covers only the pinned v3 snapshot,
not arbitrary v4/camera packets or concurrent source updates. No production
factory, native adapter, settings or shader binding contract is activated.

## Executed Gates

One bounded Dawn0.6.2 D3D12 hardware run on RTX3060Ti completed exit0 in35.631s,
errors=[]/cleanupErrors=[]. Nsight did not run and clocks/settings were unchanged.
Capture/query/field pins are the same as docs/relief-texture-2026-11-06.md.

- All11463 roots, including5719positive roots, match canonical bytes exactly.
  Root SHA0437efddd1601369ce2b47914124049f228e7bc14c2576ae0935bb5e29d8ed36.
- All262144 sky output words match canonical bytes exactly, including unused
  poisoned records. SHA02610c68e3bc8ca0d51b9914d4b3ad0345cdb80aca0c3680b151b959a9244c3d.
- Zero directions yield11463 exact -1misses; omitted root dispatch preserves
  every poison word. These are real output controls, not source assertions.
- A dedicated GPU probe returns all128frame bytes. Flipping bit0 of its first
  uniform frame word changes exactly that output bit. A mismatched descriptor
  with a zeroed uniform frame recovers the original field through the fallback.
  These controls prove probe consumption/fallback, NOT root/sky sensitivity to
  the changed uniform; no such broader claim is made.
- Packet144bytes, descriptor2695220, SHA
  f5619911ddb46b62a7acb5f1bed13da9b3257c029ba8005ae98cf466bb6b1d07.

`tools/verify-relief-frame-uniform-readback.mjs` independently checks eleven
retained artifacts against the pinned field retained by the previous texture
experiment. Tests include coordinated rehashed mutations, complete padding,
exact miss/poison values, tails and full query/color pins. This is offline
consistency verification, not a replacement for runtime attestation.

## Cost

One process/device, ten discarded warmup rounds and ten measured rounds with
rotated/reversed mode ordering; exact output comparison after every dispatch.

| Component | Original Median ms | Frame Uniform Median ms |
| --- | ---: | ---: |
| Selected root batch | 3.145728 | 3.276800 |
| Complete captured sky output | 1.114112 | 1.441792 |

The candidate is4.17%/29.41%slower, respectively. Observed pipeline creation:
root1524.691ms/frameRoot2614.201ms; reference10203.454ms/frameReference15407.592ms;
frameProbe18.619ms. These are not cold-cache or universal compiler measurements.
No upload/residency, ordinary browser frame, whole Solar or Metal acceptance is
inferred. The candidate FAILS cost and remains inactive.

## Generated Code And Next Action

A separate bounded baseline bodyQuery shader dump completed exit0 in2.315s,
pipeline1611.520ms. WGSL SHA
69a59569559cfde237529e48cd6511d69e5555a3f2296f754e8347087009b2cc;
dump SHAc2576ad1a7fd4a25983c20bfdda0c985bb3c3832f47eff59bba22b64f10342a6;
extracted HLSL SHA5402de42d8c70f6442edf65d37db97eb0499d8c8b0e139c08a14d16b7740a5e9.
DXC cs_6_8/O3/IEEE strict; no unsafe compiler flags.

The fixed optimized-DXIL analysis in tools/analyze-relief-frame-dxil.mjs traces
the actor descriptor from relief word15 to affine raw-buffer-load offsets.
It finds28static sites across24distinct frame offsets; NONE of those sites is
in a control-flow cycle (1899blocks). This is partial recognized-site evidence:
not all32frame words, not all possible pointer expressions, not machine SASS,
register/spill analysis or a causal timing fraction. It contradicts treating
the source-level constructor repetitions as proof of repeated loop loads.

Crucially, handle40 is not the only compiler alias for this resource. The
analyzer follows all eight exact annotateHandle aliases of raw relief handle3:
40/1288/2379/3376/4875/5753/6955/8056. Their314static scalar raw-load sites include
167sites in CFG cycles. The52unclassified addresses through handle40 alone are
also noncyclic, but this does NOT mean all height reads were hoisted. Counts
describe compiler IR locations, not dynamic loads, latency, bandwidth or time.
Next trace addresses/consumers of those167sites before choosing an optimization.

Do not rescue this failed candidate with branch/entry-admission/helper-spelling
sweeps. Inspect actual dynamic height/interpolation/traversal dependencies or
machine code next; establish a fresh mechanism before another GPU candidate.
The full original goal remains ACTIVE, and application FPS is NOT fixed.

## Reproduction

Run native/tools/profile-dawn-sky.ps1 with -Standalone -ReliefFrame,
-RootQueries <pinned queries.bin> and the existing mandatory capture, original,
Solar input, isolated Dawn module and fresh output arguments. The two relief
transport flags are mutually exclusive; backend-label/fusion/profiler combinations
reject. This does not require access to hardware performance counters.

Evidence: docs/evidence/relief-frame-uniform-20261106 retains report/guard,
generated stages, eleven binary readbacks and the baseline compiler dump/report.
The original20.6MBfield is not duplicated. Focused tests and compiler-CFG tests
are CPU-only; ordinary pipeline assembly is not GPU compilation or visual QA.
47focused tests and9compiler-CFG tests pass; the final expanded suite passes
279tests/0fail/0skip (tests.log.gz). Ordinary pass assembly succeeds. Neither
check is an application build/image/FPS gate. Independent Codex worker authored
packing/readback/CFG tests and reviewed the coordinator's alias accounting;
no paid Cursor retry. Owned GPU/compiler processes3824/31804 are terminal.
No production activation/deployment or browser/security/counter setting changes.
