# Parent-Fine Cohort Integration

## Source And Ownership

Follows the positive full-Solar creation gate, not another compile experiment.
The shared manifest now recognizes `parent-fine-v1` and calls the registered
existing fine-parent transform across all relevant transport/simple passes.
Production Solar remains exactly SHA256
d08069ed46651fe4a31e10c72e73d2288090cffeb2addd6db74f585181d1e13a.
Full/default module output, manifests, bindings and record strides are unchanged.

`engine/terrain/relief-source-capability.mjs` adds exclusive `parentFine:true`
selection: exact overview stays overview; exact version1+one fine window selects
parent-fine; every point, second-window or unsupported payload selects full.
The existing legacy/adaptive/point-pair modes retain their prior behavior.

Browser QA policy retains mode `parent-fine` across overview startup. Requires
exact loopback, framePerf=1, reliefSourceCohorts=1 and reliefParentFine=1. Ordinary
local/remote defaults remain full. Specific orbit-inside/near/far precision
routes additionally allow this new explicit policy; older precision modes and
other policies are not broadened. Conflicting point-policy flags reject.

`rhi/webgpu-pro-pipelines.js` uses existing source x cloud banks and publication
leases. `rhi/webgpu.js` carries the policy through both preparation and stale
commit checks, validates direct uploads, and atomically publishes owned packet,
all-eye bind groups and source token using the existing transaction path.
Growing point/second-window data requests full, which remains absorbing. No
callbacks publish early and no unsupported data is discarded to retain speed.

## Checks

Codex worker edited only registration/manifest and its five tests. Coordinator
implemented policy/RHI/tests. Independent review found no concrete new issue.
No paid Cursor retry under the existing provider breaker.

Full Node suite2988:2961 pass/27 skip/0 fail,60.854s. Focused48 pass before the
additional direct-upload guard test; full suite includes that guard afterward.
All transport families, wet/cloud and prune modes compare to exact manual
specialization; full/default identity and the recorded Solar hash are checked.
CPU tests cover overview->fine ownership, caller mutation, delayed readiness,
two-eye bindings, rollback, direct-upload rejection, cloud bank and full fallback.
One initial bank test incorrectly waited for `ready` before explicit cloud
publication; corrected to the existing `prepared` protocol, no renderer change.
Assembly passed; offline native check16.57s/52 existing warnings passed.

Shared WGSL registration is used by browser and native assembly. This does NOT
add a Rust native runtime cohort selector or prove native image/performance
parity. Previous numeric/production-compile gates are separate evidence and
were not rerun unchanged. No new GPU execution accepted at this source checkpoint.

## Runtime Gate

Build clean source, stage only private QA bundles, then use the existing tab:
`?qa=orbit-inside&framePerf=1&gpuPassPerf=1&reliefSourceCohorts=1&reliefParentFine=1`.
Observe actual overview->fine source publication, complete required passes,
image/console and frame cost. Check growing detail fallback independently.
The original full image/HDR/ordinary/native/public gates remain open; do not
publish a new default merely from passing host tests. Public remains1b5f3774.
