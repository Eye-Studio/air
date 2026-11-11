# Primary Relief Tail In The Real RHI

PROGRESS, not a released performance fix. The shared four-stage candidate now
executes in the actual selected production RHI, including real Rocket mesh,
atlases, reflections, atmosphere, rigid draw, output/post/blit. Ordinary browser
and native hosts do NOT register or select it. Last verified runtime9d1f8d7a0
was not redeployed. User browser tabs were untouched.

## Shared Implementation

`shaders/webgpu/relief-primary-tail.mjs` uses the canonical monolithic seed and
bounded advance from `relief-root-continuation.mjs`. Its dependency-pruned stages:

- Seed: original camera/trace/store, append ONLY pending roots to a compact queue.
- Prepare: clamp count to actual storage capacity and write indirect dispatch args.
- Advance: one canonical1024-step chunk per pending record, retaining full state.
- Finish: require zero overflow/pending/invalid; validate per-record tags/viewport,
  reuse retained completed root and canonical traceScene/storePrimaryHit. This
  recomputes the nearest-object/material/normal result, not a terrain-only patch.

ABI:16B atomic queue header,112B records (16B pixel/tags +96B root),16B parameters.
The current QA capacity163840 costs18,350,096B. This is NOT a final memory budget
for arbitrary display sizes. Per-view epoch/viewport inputs must be valid and
immutable, and the caller must reject incomplete/overflow/invalid frames.
There is no ordinary host snapshot/pinning/admission policy or cross-eye ownership
integration yet. GPU error controls for arbitrary malformed seed parameters are
not claimed by the valid fixed-parameter capture.

`tools/helpers/relief-primary-tail-rhi-hook.mjs` inserts these stages after the
real primary pass and BEFORE lighting/reflection consumers. It borrows actual
RHI scene/primary resources, keeps view parameters owned, and fences each frozen
QA frame. No CPU readback occurs between primary and dependent consumers.
Ordinary live streaming/multiple simultaneous views are not qualified by that
serial fixture. Bind groups are cached by pipeline bank + actual scene/target
identities. The original scalar reference changes ONLY its1024 ceiling to32768
in a private QA shader; this is not a production budget increase or an analytic
first-root proof.

## Actual Execution

RTX3060Ti/D3D12, render512x320/display1024x640. Input matches the earlier frozen
Rocket direction sweep. Owners, all terminal:

-17276 exit1/75.853s: selected checkout's OLD dependency selector rejects
 atomicAdd. No rendered frame. Its cleanup device-destroyed diagnostic is retained,
 not described as a spontaneous driver crash. Successors use current selector
 only for new stages; exact source snapshot retained.
-23440 exit0/168.623s: actual integrated frame, three direction captures.
-1768 exit0/167.230s: candidate/reference/repeat full-frame image comparisons.
-23040 exit0/158.483s: same qualification with one-time indirect preparation.

Horizon queue930records, overflow0/pending0/invalid0. The earlier limit counter931
also includes a ray that finishes exactly at the limit:930pending is not an
off-by-one claim. Down/sky queues are empty. All three full final RGBA images
match their completed scalar references AND repeated candidates byte-for-byte.
Versus the old truncated frame: down/sky remain exact, horizon changes5590pixels,
max86levels. The old image gate is not rewritten as pass; recovered geometry is
checked against an explicit completed full-frame reference instead.

## Cost Finding

These are sequential28measured GPU samples after12warm per view/variant, NOT an
ABBAAB performance qualification or ordinary browser FPS. Latest single-prepare:

| View | Candidate Median / P95 | Completed Scalar Reference Median / P95 |
| --- | --- | --- |
| Ground | 3.342336 / 3.342336ms | 3.145728 / 3.211264ms |
| Horizon | 9.568256 / 9.961472ms | 8.060928 / 8.323072ms |
| Sky | 2.228224 / 2.228224ms | 2.097152 / 2.162688ms |

Initial reference capture had32identical prepare dispatches; count is immutable
after seed, so encoder now prepares ONCE and retains31bounded advances +finish.
Unit protocol and actual GPU validate this command reduction with IDENTICAL
WGSL and final images. Horizon median remains9.568256ms: this did NOT establish
a performance gain. Do not repeat this same experiment looking for a better tail.
Prior horizon primary timer is4.718592ms vs5.570560ms reference; other timed
lighting/atmosphere medians match. Full-frame includes unlabelled tail work,
but primary's own per-pass timer does not. Next separate advance vs finish GPU
cost with an explicit diagnostic capture, rather than infer their exact split.

## Evidence And Gates

`tools/relief-primary-tail-rhi-evidence.mjs` recomputes viewport/sample/resource
checks, PNG->RGBA identity, queue and error/readiness gates. Missing samples,
invalid/pending/overflow, absent real continuation, and rehashed changed pixels
are rejected. `performanceQualified` and `browserFpsQualified` remain FALSE.

- `docs/evidence/relief-primary-tail-rhi-20261111/captures.json.gz`:453528B,
  SHA256 ed2681f4a94ffcc69f4c10e6be4edc8ceae65b390c47142820cfbeca6babfe3a.
- `docs/evidence/relief-primary-tail-single-20261111/captures.json.gz`:394679B,
  SHA256 375ff961a3e2d852d3af27c7d01ea930d211397693d0d03649f8070b57849dfd.

Sources/actual WGSL/PNG/readiness/decoded GPU timestamps/decoded queue headers/
owner logs and the failed initial attempt are authenticated using the existing
local-query parent blob store. Queue header evidence is decoded JSON, not a
retained raw buffer. New tests27PASS without skips, including eight actual Naga
module validations. Bounded Codex worker added only source tests and is closed;
Cursor paid-timeout breaker unchanged. No new terminal windows or live GPU jobs.

NEXT: attribute the retained cost regression, keep all exact-image/error gates,
then qualify ordinary host ownership and backend admission. Reported browser3FPS,
long NVIDIA full-scene compilation, all-terrain/view coverage and native parity
remain OPEN. Do not activate a slower candidate merely because it renders
correctly, or replace the user's detail with a cheaper field.
