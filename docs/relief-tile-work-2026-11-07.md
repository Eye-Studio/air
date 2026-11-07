# Hot Tile Work And Two Long Solar Queries

## Finding

Previous877f41d5e made progress by exposing480 actual tile-stage intervals.
This continuation partitions already retained full-frame GPU counter images
onto the exact same twelve tiles. No new GPU execution or production change.

| Tile | Expand Steps | Solar Steps | Solar Max Steps/Root |
| --- | ---: | ---: | ---: |
| 0 | 19215 | 20113 | 361 |
| 1 | 104184 | 105706 | 796 |
| 2 | 42242 | 45206 | 399 |
| 4 | 1582 | 2797 | 1024 |
| 5 | 193174 | 189128 | 436 |
| 6 | 126416 | 147017 | 1024 |

Other tiles have zero counted relief calls/iterations. Frame totals reconcile
exactly: Expand486813 steps/19636 retries/28853 calls; Solar509967 steps/204623
calls. Expand6 has7883 calls and zero budget-exhausted rays;114779 of126416
iterations belong to interval-exit misses. These counts exclude normal work.

Exactly TWO pixels have a maximum single Solar root of1024 iterations:

| Pixel | Tile | All Solar Steps | Calls | Other/View/Camera-Sun/Volume-Sun Steps |
| --- | ---: | ---: | ---: | --- |
| 236,256 | 4 | 1045 | 14 | 0 / 15 / 6 / 1024 |
| 559,453 | 6 | 1042 | 14 | 0 / 12 / 6 / 1024 |

The scoped image matches the reference step total at EACH pixel. Thus these
long roots belong to volume sample-to-Sun optical depth, not the camera-Sun
or reflected view query. This gives concrete caller/pixel targets for the next
observation, rather than another generic tile5 traversal rewrite.

The preceding timing profile measured Solar4~2.028ms versus Solar5~1.371ms,
despite2797 versus189128 counted iterations. Total iteration counts cannot
predict stage cost. Long-tail divergence is a hypothesis, not established
hardware causality.1024 iterations alone do NOT prove budget exhaustion: the
last iteration can return normally. No budget, sample count or quality cut.

## Source And Data Qualification

These counters are historical GPU readbacks for original217/7ec4d923..., not
fresh post-wrap counter captures. Both repetitions of EACH of the three images
were reread and found byte-identical. Deterministically regenerating Expand,
Solar and scoped diagnostic captures reproduces exact known capture hashes
f661f672...,57869151...,12913901... from the pinned original.

The profiled b2237574... capture is reproduced BYTE-FOR-BYTE by the existing
`reliefWrapCapture` transform. Original/published payload bytes and tile schedule
are identical. The only shader delta is the already reviewed integer wrap
identity in Expand/Lighting/Solar. This supports spatial correlation; it is NOT
a fresh GPU measurement of post-wrap iteration counts or proof that compiler
changes cannot affect floating execution. Raw data and qualification receipt
are preserved in `docs/evidence/relief-tile-work-20261107/`.

Raw report SHA:
`adb12c16f89e2996a1c6f18a865b42aadaa6bc7edaad7c49e6e0b4a7625c1b6a`.

## Implementation And Verification

`tools/relief-tile-work.mjs::analyzeReliefTileWork` reuses the existing Expand,
Solar and scoped decoders, without a second binary16 implementation. It rejects
nonshared-buffer/extent errors, sparse/overlapping/out-of-frame/gapped tiles,
checks reference scopes per pixel, crops exact8-byte rows and reconciles all
tile totals with the full frame. Tile metadata is detached from caller objects.
This pure analysis is not imported by ordinary rendering or asset preparation.

Six synthetic tests plus two retained-evidence tests cover crops, partial edges,
coverage, mutations, per-pixel matching, every full/tile summary and the two
specific long-root pixels. Existing source/counter tests are also run. An
initial combined run exposed9 stale historical-source tests after the admitted
wrap change; their fixtures are repaired explicitly to the exact pre-wrap
source pins, NOT by widening diagnostic admission or hiding failures.

Final combined verification:33tests PASS/0skip/0fail, including actual Naga
validation of counted historical full/single/fused Expand and Compose:

```text
node --test tests/relief-tile-work.test.mjs tests/relief-tile-work-evidence.test.mjs tests/specular-relief-counters.test.mjs tests/specular-solar-relief-counters.test.mjs tests/global-relief-seam-wrap.test.mjs
```

This is not the complete test suite or a new GPU pipeline run. The production
wrap guard and diagnostic source-admission pins remain unchanged.

Next observe the actual new-source volume-root arguments, sample indices,
termination classes and final state for these two pixels. Existing finite-
stagnation work in `docs/ordinary-earth-cost-2026-11-03.md` remains unaccepted:
these maxima are NOT yet a stationary-state witness and do not justify importing
its guard or rerunning its completed synthetic/component gates.

No actual-root argument capture, fixed-state proof, causal timing intervention,
scene FPS improvement, native/browser parity or production deployment here.
Full original goal remains ACTIVE.
