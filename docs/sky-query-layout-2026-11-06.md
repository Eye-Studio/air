# First Sky Query Scheduling: Two Cost Rejections

Successor to `docs/sky-query-color-2026-11-06.md`. Neither experiment is admitted
to the renderer. Shared shader factories/default WGSL and RHI are unchanged.
Rejected generators live ONLY in `tools/sky-query-layout-candidate.mjs`.

## Methods And Invariants

The interleaved control stores view/Sun requests at2i/2i+1. The coherent candidate
places views in[0,N) and Sun queries in[N,2N), without changing any origin,
direction, intersection, density sample or sequential color reduction. Its
prototype layout version3 is a diagnostic contract, not a production ABI.

The shared-Sun candidate (diagnostic version4) additionally has ONE writer,
record invocation0, compute the view-constant camera/Sun request at slotN.
This occurs BEFORE record0's sky eligibility; otherwise an opaque record0 could
incorrectly suppress all sky Sun attenuation. Other invocations write only
their view request. It uses a fresh current tile/view/snapshot generation,
not previous-frame data or an approximate cached optical-depth/sky context.
It adds no dispatch. Volume requests keep their original twelve-slot layout.

An independent review found two unsafe malformed-capacity cases during development:
using a clamped array count to place the Sun region disagreed with consumers'
admission-based offset, and a view-only bound did not certify the Sun index.
The tool now uses admission-based offsets consistently and rejects actual array
capacity overflow on both producer and consumer. It NEVER remaps addresses
under truncation. Those regression tests remain, alongside odd/even bijections,
current readiness guards, unique writer and byte-preserved math checks.

## Actual GPU Evidence

Real Dawn/D3D12 RTX3060Ti, driver32.0.16.2114, pinned published scene and exact
post-Expand Vulkan-produced input records. This is the SAME captured sky-branch
fixture, not new ordinary browser/native coverage or Vulkan/D3D12 Expand parity.

Both layouts match all262,144color words of canonical direct getSkyColor.
Missing first-root and wrong volume-generation controls leave every color word
poisoned in both layouts. Validation/uncaptured errors/device losses0; exit0.
All ten measured rounds retain color identity after ten discarded warmup rounds.
Four variants rotate/reverse execution order within the SAME device/process.

| Variant | Published First Queries | GPU Total Median ms |
| --- | ---: | ---: |
| Canonical direct sky | n/a | 1.114112 |
| Interleaved split graph | 10,174 | 1.572864 |
| Coherent regions | 10,174 | 1.638400 |
| One shared Sun request | 5,088 | 1.638400 |

Values include all five split passes. Timestamp granularity is visible in the
raw samples (~.065536ms steps); do not infer fine differences between candidates.
The shared-Sun first kernel still measures about.92..1.05ms despite removing
5,086duplicate requests. This rules out a measured win from THESE layouts
on this fixture, not all scheduling techniques. It does not establish
instruction/register/occupancy causes that were not measured. Clocks were not
sampled; absolute values across previous runs are not comparable foreground FPS.
All candidates remain slower than the within-run reference: cost gate REJECTED.

Important source-verified limit: all first-root variants STILL dispatch the
capacity131,072threads/2,048groups, not the5,088published queries. Volume root
dispatches786,432threads/12,288groups. Reducing readiness counts did not reduce
launch extent. These experiments do NOT test compact active-work queues or
GPU-produced indirect dispatch counts. Do not confuse ready-query reduction
with fewer launched invocations.

Full color SHA remains
`02610c68e3bc8ca0d51b9914d4b3ad0345cdb80aca0c3680b151b959a9244c3d`.
19gzip readbacks (~483KB), actual reports and phase logs are retained under
`docs/evidence/sky-query-layout-20261106/`. The earlier coherent-only run is
separately retained; do not confuse its pre-review bounds with the final tool.

Independent `verify-sky-query-layout-readback.mjs` checks all artifact hashes,
every32-byte request/ready/root permutation, active/inactive poison coverage,
the ONE canonical shared-Sun request and all full-color controls. Tests derive
sky indices from the pinned exact input artifact; rehashed request corruption,
changed roots and a duplicate shared writer reject. The shared query count is
verified from actual GPU readiness, not inferred from shader source alone.

## Cleanup And Checks

The experimental factory options/helper were removed from `shaders/webgpu/`.
The tool now makes exact fail-closed edits to default-generated sources, so no
rejected renderer settings or unused ordinary kernel variants remain. All eight
source/clone candidates match pre-removal factory SHA pins. On the ACTUAL
published capture, all five used candidate modules also match the retained GPU
run source hashes exactly after relocation; no second GPU run was needed for
byte-identical shaders. Default source SHA pins remain unchanged.

112focused Node tests pass/0skip/0TODO. New variants passed actual Dawn pipeline
execution, not merely assembly. No full repository build, ordinary image/FPS,
native Rust/Metal, complete Solar or release acceptance is claimed. One Codex
worker performed independent source tests/review and tool-only cleanup; Cursor
breaker remains in force. Owned GPU jobs are terminal; no windows/security/
driver/counter settings changed. No QA-only deployment was made.

## Next

Do not retry coherent regions, shared Sun, the rejected typed-origin kernel or
earlier full camera-context/header-memo variants unchanged. The view-distance
query launch/execute boundary now needs active-work attribution. A concrete
untested next route is GPU queue compaction + record-to-query mapping + indirect
dispatch for both first and volume queries, preserving per-record reduction
order and fresh generation. Unlike these failed layouts, it would reduce the
launch extent. Include finalization/map/indirect overhead and omission controls;
do not declare a win from fewer requests alone. If cost still fails, inspect
generated-code/register/memory or traversal evidence versus the inlined path,
not another packing or color-formula edit. Preserve exact roots/colors and costs;
only after a real component win proceed to complete Solar/full-frame/ordinary
integration. Original broad goal and public/native performance remain OPEN.
