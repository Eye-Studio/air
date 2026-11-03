# Small Point-Source Seed Writer

Successor to `point-view-owner-aa-2026-11-03.md`. Previous turn PROGRESS:
reusable source owner and five-phase enclosure. This adds a real small shader,
GPU packet and RHI resource component, not another unchanged ray-model replay.
It is NOT yet imported by the ordinary game draw loop or publicly deployed.

## Shared Shader And Packet

`shaders/webgpu/point-seed-writer.mjs` builds a10745-byte WGSL writer from
canonical point-height sampling, radial altitude, frame decode, coverage and
camera functions. It deliberately excludes coarse/fine-parent height paths,
global marching, lighting and normals. `bracketed-relief-refinement.mjs` now
accepts an optional validity-bearing field sample callback; default old source
is unchanged. `point-view-root.mjs` can consume supplied source-height bounds.
All calculations remain in shared WGSL, not a new Rust-only geometry policy.

Every point-only field evaluation checks weight==1 and a finite residual;
invalid samples return an explicit validity bit, never a fake zero field or
NaN-based authority. Source/header, resolution, AA phase, ray enclosure,
prefix end, bracket and convergence guards leave unsupported pixels UNKNOWN.
RGB is explicitly0 and w is metric distance or exactly-1. The existing Trace
consumer can retain authoritative material/normal and local/masked/object
competition; integration must preserve that behavior rather than trust RGB.

`engine/terrain/point-view-plan-packet.mjs` encodes a bounded dyadic lookup:
32-byte LE header, then48-byte cells with lower/upper direction, source-height
intervals, valid bit and prefix end. Constant-time integer lookup handles odd
image dimensions and empty tiny-target cells. Bounds pack outward to f32.
At default depth3 the packet is3104B; maximum12320B, hard16KiB budget.
Partition/alignment/overlap/gap and candidate metadata validate before allocation.
Independent Codex Carver implemented the codec and7tests, completed/closed.
Source-owner `packPrepared` returns owned bytes only for a currently matching
branded source/view; stale records return null.

## RHI Ownership

`rhi/point-seed-writer.mjs` demand-creates one async pipeline with only borrowed
496B uniforms, relief storage, rgba32float output and an owned plan buffer.
It caps code size and view slots, uses distinct16KiB plan buffers for each view,
and never destroys borrowed resources. Plans are written before dispatch;
invalid/absent plans write a zero-phase header and overwrite the WHOLE target
with UNKNOWN, never leave stale coverage. No per-frame await or GPU readback.
Initialization checks cancellation before/after pipeline creation; partial
allocation failures retire owned buffers. Disposal requires a finished/discarded
encoder and fences the queue, including lost-queue failures. Caller owns submit.

Mock tests verify this JS owner lifecycle/binding contract. They do NOT prove
actual browser execution of this RHI class; that consumer remains a game gate.
The output target must include STORAGE_BINDING in addition to its sampled use.
No ordinary target flags, RHI branches or shader bank defaults changed here.

## Actual rgba32float Execution

`native/tools/point-seed-probe/` is a small standalone headless QA executable,
NOT another native renderer. It consumes the EXACT generated WGSL, source,
uniform and plan bytes; writes an actual rgba32float texture on Vulkan; copies
padded rows back; checks every RGB/alpha texel and256fixed depth witnesses.
The target begins with0xa5 poison, so omitted writes cannot masquerade as valid
zeroes or UNKNOWN. No shader surgery/output-buffer substitute was used.

RTX3060Ti/NVIDIA617.42,788x559, captured23/0/4000m point source:

| Input | Positive | UNKNOWN | Invalid/Poisoned |
| --- | ---: | ---: | ---: |
| Valid plan/source | 440492 | 0 | 0 |
| Zero phase mask | 0 | 440492 | 0 |
| Unsupported v4 header | 0 | 440492 | 0 |
| Point frame moved outside support | 0 | 440492 | 0 |
| One fallback leaf | 330172 | 110320 | 0 |

All256valid depth witnesses qualify against the stored continuous model;
maximum error0.000972033m. Gates were fixed before execution:>=95%surface,
>=240positive witnesses,<=.01m sampled error,0invalid. Source/input/shader hashes
are regenerated and checked by `tools/point-seed-writer-fixture.mjs`.
Observed first pipeline creation81.8022ms, cache uncontrolled. This is NOT
cold browser startup, GPU execution time, scene FPS or a speedup versus a
different larger diagnostic. Negative controls are correctness runs, not timings.

The initial Rust helper build caught two `.5` syntax errors; corrected before
any GPU run. Final build additionally checks u64-to-u32 dimension conversion;
that host-only check changed after the five GPU reports (valid dimensions and
shader/data path unchanged). Final helper builds offline, vendor warnings remain.
Cargo.lock pins this standalone QA dependency graph; main native Cargo files
and the user's native game process were not modified or restarted.

## Evidence And Acceptance Boundary

`docs/evidence/point-seed-writer-2026-11-03/` retains five exact shader fixtures,
small uniform/plan payloads, receipts, reports, analyses and full tests/build log.
Large relief payloads regenerate from the previously pinned actual-source archive
instead of duplicating five copies in Git. Reproduce into a NEW directory:

```text
node tools/point-seed-writer-fixture.mjs generate <new-dir> valid
point-seed-probe.exe <new-dir>/fixture.json <new-dir>/report.json
node tools/point-seed-writer-fixture.mjs verify <new-dir> valid
```

Other modes:unknown-plan,wrong-source,outside-point,partial. The native helper
only executes shared shader/data contracts; it does not duplicate CPU qualification.
17focused tests PASS including unmodified shader Naga and actual reports.
Full3867/3835PASS32skip0fail44.404s with explicit Naga. No new server/browser/
visible window/native game, source acquisition, ordinary integration or deploy.

NEXT wire this component to the LIVE uploaded v3 source and actual per-view
uniform/frame in private RHI, replacing the old raster seed in that mode (not
stacking both). Reuse sampled seed target with storage usage. On any source/
plan/bank failure overwrite UNKNOWN and retain canonical Trace fallback; do not
fallback to an unqualified approximate mesh seed. Preserve masks/local terrain,
history invalidation, scene cancellation and queue retirement. Then actual game
GBuffer/image, all-phase/moving/source-boundary and whole-encoder cost/startup
gates before public promotion. JS preparation/native shared-core consumption,
stereo, bounded moving-view reuse and the full original goal remain OPEN.
