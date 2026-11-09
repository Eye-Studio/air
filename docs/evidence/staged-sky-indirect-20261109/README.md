# Staged Sky Indirect Evidence

Lossless archive of two completed D3D12 workloads. Packing and evidence tests
do not run a GPU, compile shaders, or promote a runtime feature.

## Runs

- `cost`: `admittedsky-staged-field-frame-1/gpu`, Sun75, 512x320,
  six alternating warmed pairs. Exact median 34.89792 ms; field median
  28.442624 ms, including the radiance producer and tiled consumer. The one
  geometry build occurs during untimed warmup; all six timed fields reuse it.
  Composed-output relative L1 is 0.0001009249920290742; maximum channel-relative
  error is 0.0025884383088869713 with a 0.01 denominator floor. Denied-policy
  output is byte-identical to exact.
- `affinity`: `admittedsky-staged-field-affinity-1/gpu`, Sun75 and Sun15 in
  two same-camera 512x320 rectangles of a 1024x320 target, one encoder per
  exact/field route. Two field tables differ, one geometry build is reused
  once, both crops pass the archived accuracy gates, caller frames mutate to
  intensity72 and clear before submission, repeated submit returns the same
  completion promise, and both owners drain. Relative L1 for the two crops is
  0.0001009249920290742 and 0.00030745714654790507. This is not a timing run.

## Source And Provenance

Each run retains its exact report-pinned source, emitted WGSL and pipeline
requests, scene/primary inputs, raw outputs, reports, completion/progress files
and parent stdout/stderr. Cost also retains all 24 raw GPU timestamp values.
Reports assert execution/accuracy success and no errors. Empty process logs do
not independently prove an exit code or wall time; no process receipt is invented.

Cost executed the older composer without the owned producer/consumer frame
forwarding or repeated-submit completion map, and without retained-input
coherence guards or the device watchdog. Affinity executed the later snapshots
with those guards. The archive does not substitute today's files for either
generation or claim automatic equivalence to later repository source.

`index.json` authenticates each raw and gzip payload by SHA-256 and length.
Tests additionally pin both original report hashes and check every original
report pin. This is integrity authentication, not a digital signature or an
independent observation of execution. Byte-identical payloads reuse gzip blobs
from the fixed sibling `indirect-primary-frame-20261109`; its original index
is retained as `support["prior-primary-index.json"]` in the index.

## Appendix: Source Divergence

This appendix compares ONLY the cost and affinity executed snapshots. It does
not establish equivalence to current source, backport the later fixes into the
cost measurement, or extend affinity's lifetime evidence to the older composer.
All hashes below cover original raw bytes, including original line endings.
There is no normalized repin, source restoration or edited executed payload.
The evidence test rejects any additional source divergence between these runs.

| Executed source | Cost SHA-256 | Affinity SHA-256 |
| --- | --- | --- |
| `rhi/webgpu-staged-point-sky-indirect.mjs` | `429ecfd1b17f0fb2800ed710e1bfaa1aebb6d78bf509a4ce92a66e37814b3319` | `f31225736b345e09283eccca31b5c3ecea04deb7b9bf1c5c08e88727cd56f8d2` |
| `tools/helpers/retained-indirect-gpu-inputs.mjs` | `45f50f0f0f1614853270136d34e68841c14fdd801970fbd83deea2c907785b85` | `174fda40fa75232ce6eb4f08bffaba4b255e78334c3b1c37af680e85b1f8d743` |
| `tools/staged-sky-frame-cost-gpu.mjs` | `cdb13060e6233cda7cf382e8898ad7d57058eb9cb7db08f0f186199905bb5143` | `354c4d8602f64496e9d05d80ec7d691e3fae63bdd855fdf33863ee9e7ea19ffc` |
| `tools/helpers/staged-sky-affinity.mjs` | Not present | `3ea8d8e33effa392fb5b167b4515dbb7a0795076795c93d40fda0eda8e823a0c` |

Composer divergence adds owned frame/origin capture before policy execution,
owned producer/consumer forwarding (including denied-policy fallback), and
the repeated-submit completion map. Retained-input divergence adds camera,
origin, primary-source, contract and scene-byte coherence guards plus duplicated
target initialization for two views. Driver divergence adds the affinity mode,
policy-mutation setup, two-slot configuration, guarded-input arguments and the
100-second device watchdog. The added affinity helper encodes the changed-Sun,
same-encoder two-view/caller-mutation workload and its assertions. These are
bounded host/harness changes, not a claim of a newly measured cost after fixes.

All other retained source snapshots and all common emitted WGSL, pipeline
requests and scene/primary input payloads are byte-identical across the runs.

## Reproduction

From the repository root, validate the checked-in archive with:

```text
node --test tests/staged-sky-evidence.test.mjs
```

To repack the original local run directories, provide absolute paths and a new
output directory beside the fixed primary-evidence sibling. Existing output
directories are deliberately refused:

```text
node tools/pack-staged-sky-evidence.mjs <absolute-cost-gpu-dir> <absolute-affinity-gpu-dir> <new-absolute-output-dir>
```

The Node tests independently decode F16 outputs, reconstruct material-group
error reductions, alternating timestamps and medians, exact-denial equality,
two-view crops, Sun/frame witnesses, changed tables and owner retirement counts.
They also reject corrupted timing, nonfinite output, alpha, stale-table and
swapped-view controls. They do not reassemble current shaders.

## Limits

The experimental sampled 32 m policy is not whole-domain certification. Every
RGB F16 word in authenticated `input-8.bin` is zero in both runs; alpha is
retained separately as F16 word 18240 (7.25). Error metrics therefore concern
indirect-only composed RGBA16F output against exact staged transport, not an
independent monolithic oracle. Cost is warmed fixed-
geometry component timing, not cold geometry cost, ordinary browser FPS, or a
stability-qualified performance gate. Affinity covers same-camera/same-encoder
lifetimes, not cross-encoder overlap, VR, native parity, visual acceptance or
default activation. No new GPU run was performed to create this archive.
