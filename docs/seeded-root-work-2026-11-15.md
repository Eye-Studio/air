# Full-range fallback work and exhaustion

Status: diagnostic finding, not an FPS fix, native activation or deployment.
Original goal remains active. No iteration cap or numerical tolerance changed.

## Instrumentation

`tools/helpers/seeded-root-work.mjs` adds a private per-invocation count at entry
to globalReliefTraceSample and marks ONLY the final terminal-exhaustion return
of intersectGlobalReliefDistance. Original arithmetic and ALL return values are
unchanged. The fallback entry resets counters, then writes one u32 per pixel:
low31bits count, highbit exhaustion. Covered seeds return before counting and
leave the explicitly cleared work buffer zero. This uses the portable eighth
storage buffer, not an extra unbounded atomic counter. Result flags are QA
only and are not a new renderer clear/miss authority.

`tools/raster-seed-owner-gpu.mjs` work mode runs actual unmodified canonical
primary, empty-seed fallback and real-frustum seeded primary. Instrumentation
changes instruction cost, so NO timing claims follow from this mode.

## Actual GPU Result

D3D12 child9012 exits0 after33076.9913ms whole-process time, no GPU errors or
timeout. All four MRTs retain the previous frustum output bit-for-bit. Counts
from the final seeded dispatch, grouped by retained canonical result:

| Cohort | Pixels | Trace samples | Median | P95 | Max |
| --- | ---: | ---: | ---: | ---: | ---: |
| Changed/seeded surface | 113473 | 0 | 0 | 0 | 0 |
| Unchanged negative | 31685 | 6702154 | 106 | 1025 | 1025 |
| Unchanged positive | 18682 | 5536898 | 222 | 753 | 1025 |

Total uncovered primary work:12239052 trace-sample calls. These are calls to
the step sampler, not a count of every lower-level field/texture lookup.
Positive hits and negative results are BOTH expensive; neither can be ignored.

**1989 pixels reach the terminal exhaustion return**, all negative canonical
results, in rows58-64 across the image width. Each performs1025 sample calls
(initial sample plus1024loop samples). These are unresolved, NOT certified
empty sky. A positive result with1025calls can legitimately succeed on the
last iteration, so count alone must not be used to mark exhaustion.

This differs from the earlier dense4000m-range test, which found only1exhausted
ray. Current primary uses its actual full range. The distinction must remain
explicit; do not reuse the bounded result to certify the full camera image.

## Next Direction And Evidence

Need tighter conservative spatial/height bounds or far-field terrain traversal
that can skip safe empty segments, while retaining first-root and unresolved
semantics. Reducing1024steps or clearing negative pixels would hide the defect.
Do not repeat the same count or row-band probes unchanged. No full-RHI or
browser FPS acceptance follows this terrain-only/object-disabled experiment.

Archive `docs/evidence/seeded-root-work-20261115.zip`, SHA256
`d12391b80b9eb19a1095d986dcc0aee757094be8db883b0c100cf41d1aaeb483`.
Parent refs retain exact scalar/source/field; instrumented shader, counters,
observer source and new output are retained. Three source/drift/Naga tests and
two raw/provenance/cohort tests preserve the finding and non-acceptance.
Independent review found no source issue; explicit early-return/terminal-marker
placement assertions were added after its noted test-coverage gap.
