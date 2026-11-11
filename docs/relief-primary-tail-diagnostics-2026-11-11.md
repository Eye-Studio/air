# Tail Stage Timing And Rejected Camera Experiment

PROGRESS, not an ordinary FPS fix or runtime release. Supersedes the unknown
advance-vs-finish split in `relief-primary-tail-rhi-2026-11-11.md`.

## Actual RHI Diagnostic

`AIR_ROCKET_PRIMARY_TAIL_TIMINGS=1` splits only the QA tail into prepare, advance
and finish compute passes with six timestamp queries. It retains each48B raw
query buffer before decoding, subtracts u64 values BEFORE numeric conversion,
and validates chronological order/unwritten data. The three phases are measured
separately from CPU readback, which occurs AFTER the ordinary frame fence.
This diagnostic changes pass boundaries and pauses between frames; ordinary
performance verifiers reject it explicitly, rather than pretending it is a
paired whole-frame or browser measurement.

Owner17952 exit0/150.913s. RTX3060Ti/D3D12, original frozen field/views,40samples
per view with12warm/28measured. Actual four WGSL stages and all3final PNGs remain
byte-identical to the previously qualified ordinary candidate/reference capture.
No GPU or asset diagnostics. GPU phase medians:

| View | Prepare | Advance31 | Finish |
| --- | --- | --- | --- |
| Ground | 0 | 0.131072ms | 0 |
| Horizon | 0 | 2.228224ms | 0.065536ms |
| Sky | 0 | 0.065536ms | 0 |

Observed timestamps have64us-scale quantization; zero does NOT prove free work.
The material/nearest-object reconstruction is not the dominant horizon expense.

## Bounded Synthetic Advance Controls

`tools/relief-primary-camera-gpu.mjs` reconstructs an ORDERED930-record queue
from authenticated actual strip seed states. This is NOT the RHI's captured
atomic append order or full-frame workload. It uses the EXACT actual RHI advance
WGSL and same field/uniform bytes. ABBAAB,40frames/cohort,12warm excluded,
84measured/variant. Upload/reset/readback occur outside the timestamped region.
All output state bytes/guards/reference root distances are checked separately.

Experimental `cameraContinuation:true` is strict opt-in in the shared stage
factory; ordinary hosts and the RHI hook NEVER select it. It reconstructs the
camera ray through canonical camera helpers and rejects any mismatch with retained
origin/direction as INVALID. No new fields or less detailed geometry are used.
Owner24488 exit0/3.389s:

- Baseline advance median/P95:2.228224/2.555904ms.
- Camera experiment:2.162688/2.490368ms; exact whole queue/state/reference roots.
- Compile operations333.640ms vs935.213ms. Altered origin is actually rejected
  on GPU (one invalid record, pending0); not merely a source assertion.

The one-quantum median improvement is insufficient to justify an ordinary-RHI
integration or claim a whole-frame gain. Keep this experiment defaultOFF; no
expensive full-RHI rerun for it unchanged.

Second control uses IDENTICAL pipeline object and source, comparing31 advances
against2, ONLY for this fixture that completes in2. Owner10324 exit0/2.493s:
2.228224/2.555904ms vs2.031616/2.293760ms, exact whole state/guards/reference.
Most expense persists in the two active calls. This is NOT permission to cap
production at2 or discard pending work on other terrain/views.

## Evidence And Follow-Up

`docs/evidence/relief-primary-tail-diagnostics-20261111/captures.json.gz`733610B,
SHA2569dd38a325b45113083aea08ba0fbb260720fa8d301a070e70fb85d8edfb6374c.
Authenticated parent deduplication retains3terminal owners, raw timestamp and
queue buffers, sources/actual WGSL, error/readiness data and output images.
Tests recompute timings and warmup exclusion from raw values, reject malformed
or forged derived data, and preserve the failed promotion/performance status.

The archive CLI's growing nested mode conditionals were replaced with one
immutable mode table. Tests preserve ALL11existing output directories/run keys/
revision pins and reject unknown modes. Historical archive bytes were not changed.

Independent Codex worker wrote only the pure timestamp decoder/summarizer and
tests; second read-only worker audited browser-vs-QA equivalence. Both closed.
Cursor's existing paid-timeout breaker remains closed. No browser tab, security
setting, live native window, ordinary graph or release was changed.

NEXT: use the browser attribution gaps in
`rocket-browser-attribution-gaps-2026-11-11.md` before treating these millisecond
controls as the cause of reported3FPS. If pursuing the tail candidate, attribute
active root math/memory/register cost with appropriate hardware evidence; do not
keep rewriting tiny finish logic or unchanged dispatch preparation. Original
full-frame cost/fidelity, ordinary resource ownership, native parity and browser
FPS gates remain OPEN. Goal remains active, not complete or blocked.
