# Dark-Empty Exposure Meter Candidate

## Reproduced Cause And Scope

The protected browser meter rejected exact black and every luminance below its
local black threshold. Four wholly dark groups consequently wrote four [0,0]
records, indistinguishable from all-invalid input. `decodeExposureMeter` returned
null; `rhi/exposure-meter.mjs` retained its preceding snapshot without refreshing
its timestamp. After3seconds browser autoISO uses the existing CPU scene-luma
fallback, whose daylight terms may remain bright in space. This is a source/CPU
reproduction, not an authenticated screenshot diagnosis or a new GPU result.

This isolated candidate is based on5e5feb23b in branch codex/empty-sky-meter.
No stellar radiometry, medium parameters, exposure ceilings, adaptation speed,
fallback heuristic, pass dependency, binding, texture or buffer size changes.
No changes to the coordinator's atmosphere/timing work.

## Exact Contract

`shaders/webgpu/exposure-meter.mjs` adds opt-in `classifyDarkEmpty:false` to
both builder and decoder. The builder requires rejectBlackTail:true when this
option is enabled. Historical legacy and protected WGSL remain byte-identical
with the option omitted/false; historical decoder behavior is unchanged.

With classification enabled, a valid pixel contributes [-1,0] ONLY when its
entire workgroup peak is below1e-8. Accepted samples retain exactly the previous
log-luminance/count pair. In any group with an accepted pixel, rejected black
pixels still contribute [0,0], never dark markers. The existing four64sample
pairwise reductions produce the same32B ABI: four vec2f records, no added reads,
storage, workgroups or reductions. A zero-count group can encode a negative
integer valid-dark count in .x, from-1 through-64. All-invalid groups remain[0,0].

The opted-in decoder validates every record before interpreting it. Zero-count
sums must be zero or an integer marker in-64..-1; other values throw. Markers
are excluded from logsum whenever any positive samples exist. Real readings
return luminance/samples plus darkSamples and darkEmpty:false. Only no accepted
samples plus exactly256valid dark markers (all sampled pixels valid) yields:

```js
{luminance: 1e-4, samples: 0, darkSamples: 256, darkEmpty: true}
```

Unmarked all-zero/all-invalid and partial-invalid dark data return null, not a
dark reading. This deliberately retains absent-reading behavior if even one
sample is invalid; a small valid black subset cannot assert a dark frame. Real
accepted samples continue to follow the old policy even with invalid neighbors.
The1e-4
value is the meter's EXISTING log-luminance floor; it drives the EXISTING autoISO
target to its160 ceiling through unchanged smoothing, not an immediate exposure
jump or a star boost. The marker authenticates classification format, not GPU
submission, source identity or arbitrary buffer integrity.

`rhi/exposure-meter.mjs` opts both builder and decoder in. Snapshot generation,
freshness, invalidation, map ownership,5Hz scheduling and disposal are unchanged.
Native `native/tools/assemble-shaders.mjs` still exports the default legacy meter;
no native frontend meter parity is added or claimed.

## Verification

From this checkout:

```powershell
$env:AIR_WGSL_VALIDATOR=(Resolve-Path ../../native/target/debug/wgsl-validate.exe).Path
node --test tests/exposure-meter.test.mjs tests/exposure-dark-empty.test.mjs tests/exposure-black-tail-evidence.test.mjs
```

Focused tests include scalar F32 pairwise reduction/decoder checks,
RHI lifecycle mocks and actual Naga parsing/type validation for all3policies.
The existing retained GPU archive checks independently confirm unchanged default
legacy/protected WGSL and historical decoder outputs; that archive does NOT
execute or validate the new classified shader on a GPU.

Controls: all-zero and subthreshold finite pixels produce a dark reading;
all-NaN/infinite/negative/out-of-range pixels remain absent; one valid dark pixel
among invalid pixels,255valid dark pixels plus oneNaN, and half-invalid/half-black
all remain absent; each of four possible lit .3quarters alongside
three black quarters remains .3/64accepted samples, not an overexposed geometric
mean; mixed groups retain black rejection; uniform .0005night stays meterable;
threshold equality remains accepted; malformed markers throw. RHI mock verifies
fresh samples0 snapshots, invalid readbacks cannot renew freshness, ordinary
samples override markers, malformed data fail-closed, stale generation rejection
and disposal remain intact.

## Remaining Gates

No ordinary browser/full-suite run. Coordinator must integrate and inspect
ordinary orbital meter snapshot/freshness, selected exposure and
final images. Bright geometry can still dominate valid metering; this candidate
does not promise every orbital view reaches160 or restores all missing stars.
Do not relax existing black/bright controls or compensate with daytime sky fill.

## Owned GPU Fixture

`tools/exposure-dark-empty-gpu.mjs` is a new isolated tool; the historical
exposure-black-tail-gpu.mjs is unchanged. Run only after coordinator authorization,
from this checkout, with a fresh destination:

```text
node tools/exposure-dark-empty-gpu.mjs ../dawn-node-062/node_modules/webgpu/index.js ../exposure-dark-empty-gpu-20261111
```

Exactly3policies (legacy/protected/darkEmpty) and8cases: allblack, allNaN,
halfblack, onewholelitquarter(.3), uniformnight(.0005), subthreshold(1e-9),
threshold(1e-8), mixedinvalidblack. Inputs are raw4096B RGBA32F bins, including
NaN bits, not JSON numbers; per-case input and32B output hashes, generated WGSL
and hashes, compilation messages and decoded results are retained. Actual accepted
groups must match protected output byte-for-byte; independent .3mixed-quarter
expectations prevent black markers from biasing exposure. Mixed invalid/black
must return null, not classify a whole valid dark frame.

The1e-8 input passes through a rounded RGB dot product. Its boundary result is
recorded and the new policy must agree with protected accepted-group behavior;
a rejected wholly valid group must instead emit-64in .x. No altered threshold,
synthetic input bias or shader copy is used to force a particular boundary result.

One D3D12 owner,90second deadline, fresh output folder, no retry. Both output and
readback buffers are independently NaN-poisoned. A passed report is written only
after validation scope pop, queue completion, destruction of all3resources,
device destruction and resolution of device.lost. Failure records remain failed;
deadline termination cannot claim resource closure.

## Actual Capture And Offline Authentication

Coordinator owner25264 executed the fixture, terminal0,2026-11-11
10:55:13.493..13.865UTC (372ms). RTX3060Ti/DawnD3D12 driver32.0.16.2114;
24/24records PASS, no errors, validation scope closed, queue completed,
3/3resources destroyed, device destroyed and loss resolution observed. This
worker performed no GPU run. No repeat was required for this fixture.

Archived all40original files under docs/evidence/exposure-dark-empty-20261111/:
gpu.zip12569bytes, SHA256
52bbfbfbaef8c05243061f56a8fc460c6f6ca5efc2566cb1694ccb8bd7a0e1df.
manifest.json pins every original file by byte length andSHA256. Exact generated
WGSL, all8RGBA32F input bins (including NaN bits), all24raw32B outputs,
compilation records, original owner/report and decoded records are retained.
Captured source-file bytes were independently matched before staging. The
manifest additionally pins CRLF-to-LF-normalized source identity for portable
Git checkouts; the original capture/source hash and exact WGSL pins are unchanged.

`tests/exposure-dark-empty-evidence.test.mjs` independently validates archive
and file pins, current shader-source hash, exact generated policy modules and
input bits, then redecodes/rederives every output using the candidate. It checks
owner termination/resource closure and rejects mutated inputs, markers or report
bytes. New accepted groups remain byte-exact to protected output.

| Case | Protected | DarkEmpty |
| --- | --- | --- |
| All black | null | .0001,0samples,256dark |
| AllNaN | null | null,0dark |
| Half black/half .3 | .300000032,128samples | identical luminance/count,128dark |
| One whole .3quarter | .300000032,64samples | identical luminance/count,192dark |
| Uniform .0005night | .000499999951,256samples | identical |
| Uniform1e-9 | null | .0001,0samples,256dark |
| Uniform1e-8 | .000099999987,256samples | identical, accepted boundary |
| HalfNaN/half black | null | null,128dark,NOT a valid full-dark reading |

Run the focused checks above plus tests/exposure-dark-empty-gpu-fixture.test.mjs
and tests/exposure-dark-empty-evidence.test.mjs:18PASS,0skip/0fail. Naga validates source only;
the recorded GPU capture establishes this component result on this device.
No ordinary orbital appearance, browser adaptation, native parity, performance
gain, full-suite or main-release acceptance is claimed. Branch-only commit/push
is authorized; final integration and visual gates remain coordinator-owned.
