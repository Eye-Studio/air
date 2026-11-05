# Actual Solar Query Frequencies

Previous continuation1d9f6055d was PROGRESS: exact DXC attribution and a new
terminal-inline candidate screen. This continuation implements and executes a
different diagnostic, not another terminal-inline/cache/fission retry.
Full goal/Earth FPS remains open; no production/default shader or deployment.

## Question And Implementation

Read-only shader review identified unconditional star evaluation followed by
skyVisible multiplication in `ray-sky.js`. A dynamic zero-contribution guard
would be different from the closed constant-branch/caching candidates. Before
implementing it, require nonzero blocked-sky occurrences in the actual workload.
Otherwise STOP this candidate: source-level redundancy alone is not a benefit.

New tools-only `rhi/specular-solar-counters.mjs` accepts ONLY original frame217
Solar source from the tracked star-hash archive. Whole-source length/FNV guard,
independent SHA test, unique entry and no foreign group3/airQuery identifiers.
Counters are invocation-private/saturating; seven channels plus completion marker
reuse the existing32-byte/pixel record and shared summarizer. The entry wrapper
preserves original early returns and writes the global tile-adjusted pixel row.
Strip counters/unwrap entry and recover every original byte. No original float
expression, solver coefficient, call order, query limit or tolerance changes.

`rhi/specular-browser-replay.mjs` whitelists the additional exact ordered schema;
all existing limits, clear-before-run, scope/failure cleanup, readback and retirement
remain. `tests/specular-browser-replay-runner.mjs` adds strict loopback explicit
`?real=1&candidate=solar-counters`, selects Solar for BOTH override and missing-
write control. Instrumented benchmark/sustained actions remain blocked, including
forced clicks. No GPU allocation on page load/file selection. Not a game option.

Noether owned only the new helper/tests and independently reviewed host integration
without actionable findings. Coordinator owns owner/UI changes, actual GPU runs
and acceptance. Cursor breaker persists; no paid retry or extra worker for quota.

## Actual Browser Witness

Reused existing Chrome3/tab1570325110 and HTTPS16564. Ordinary Earth completed
its optional Specular pipeline queue and returned to Menu BEFORE isolated replay.
No restart on timeout, new game tab/server/native window, security or flags change.
QA staged exclusively at `/tests/solar-query-counters-20261105-v1/tests/`.
Source SHA c72709de61d354eedd70f015393a5535e57b81eb3db4fb82f7c2f7f071124c1f;
instrumented SHA1e683481046f5fc6a948110a70a76c1fc432c9ace8e55952f962896c1fc8df17.
Original433945096-byte AIRSPC01 frame217,788x559/440492pixels/12tiles;
capture SHA7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596.

TWO initial and TWO final uninstrumented full-F16 replays exact. THREE counter
runs (two before/one after negative control) full-F16 exact with identical entire
channel summaries. Omitting Solar rejected440492/440492 missing markers; subsequent
counter run recovered. Console errors[]. Close replay finished; same tab restored
to normal game Menu. Only verified generated staged capture copy removed after
close; original Downloads capture preserved. QA modules remain staged.

| Channel | Total | Nonzero Pixels | Max Per Invocation |
| --- | ---: | ---: | ---: |
| Sky calls | 13663 | 13663 | 1 |
| Body-blocked sky calls | 0 | 0 | 0 |
| Star field calls | 13663 | 13663 | 1 |
| Atmosphere segment entries | 13663 | 13663 | 1 |
| Optical-depth-to-Sun entries | 190960 | 27004 | 13 |
| Global march iterations | 509968 | 27004 | 1045 |
| Point height samples | 447531 | 27004 | 403 |

Max1045 is SUM across queries in an invocation, NOT evidence the1024 per-root
loop bound failed. Function entries include early rejects, not necessarily full
integration work. Frequencies do NOT attribute milliseconds/stalls/occupancy.
Observed original Solar compile30439.9ms/instrumented69357.3ms are uncontrolled
API walls, not a shader-startup comparison. Instrumented dispatch time is NOT
comparable to ordinary rendering and is not used as a performance gate.

Derived read-only DOM observations, source/capture identities and limits are in
`docs/evidence/specular-solar-counters-20261105.json`; this is a summarized receipt,
not a verbatim full browser log or per-pixel dump. Old source/star pattern is
intentional for exact comparison with the original capture.

## Decision And Checks

The proposed blocked-star guard has ZERO opportunities in this workload. CLOSED
for this Earth optimization: do not implement/benchmark it or vary the predicate
to rescue the hypothesis. Not proof that other views cannot benefit. Larger Solar
query counts inform future source/hardware attribution but authorize neither
tolerance/solver retuning nor another closed cache/LUT/geometry-approximation retry.
No FPS gain claimed and nothing deployed as a game fix.

Focused50 Node tests PASS (helper7 +owner/UI integration); full3521total/
3466passed/55skipped/0failed62010.472ms. No Rust/runtime shader changed; native
or production bundle rebuild was not required for this isolated QA module change.
