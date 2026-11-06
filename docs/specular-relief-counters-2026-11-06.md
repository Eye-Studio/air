# Actual Dry Expand Marcher Work

## Findings

Instrumented retained Earth217 on RTX3060Ti/Vulkan, 788x559. These are actual
GPU counter images, not estimated counts from JS or hardware occupancy.
Two final readbacks are byte-identical and finite:
`1c01203fcdb5782da674b0319f3054a4659240a996cbe455a44ee45d890e0270`.

| Termination | Rays | Loop iterations | Conservative retries |
| --- | ---: | ---: | ---: |
| Not called | 411639 | 0 | 0 |
| Initial miss/hit | 0 | 0 | 0 |
| Tolerance hit | 14031 | 42638 | 19635 |
| Bracket hit | 0 | 0 | 0 |
| Interval exit without hit | 14822 | 444175 | 1 |
| Budget exhausted | 0 | 0 | 0 |

28,853 root calls, 486,813 loop iterations, 19,636 retries and 515,666 root
field queries. Root field counts exclude later normal reconstruction. Iteration
p50/p90/p95/p99/max: 10/33/59/189/540. The 515 rays taking >=128 iterations
account for 115,389 iterations (23.70%); 130 rays >=256 account for 44,829
(9.21%). No ray exhausts its budget. Reducing budgets is not the remedy.

91.24% of iterations belong to rays that ultimately miss the body. Before
the body query, 3,933 rays already have a positive non-body scene hit; these
still spend 101,964 root iterations. Within that group, 1,160 body misses
consume 90,822 iterations. This identifies an actual bounded next opportunity:
avoid irrelevant late body search behind an already nearer opaque hit in dry
Expand. The counts are NOT proof that every such iteration is removable, and
are not a frame-time/speedup prediction.

Any candidate must preserve original root steps/tolerances until a result cannot
win scene-nearest selection, explicit patch traversal/masking and exact hit
normals. `traceOpaqueSceneResult` also returns body distance: a shortcut must
not change distance-clipping/atmosphere consumers. Current dry Expand consumes
only `.hit` through `traceSceneEx`; Solar has multiple different root queries
and is outside this measured scope. Preserve original full-image/cost gates.

## Instrumentation

`tools/specular-relief-counters.mjs` admits only the previously independently
audited full/single/fused/retained dry Expand source SHA pins. It leaves root
arithmetic/returns unchanged, adding invocation-private iteration/retry/class
counters. The unused compact `pad` stores an exactly representable 24-bit
integer: 11 step bits, 10 retry bits (at most 512), three class bits.
The unused stored `atmosphereDist` carries the pre-body foreground-hit flag;
all downstream ordinary member consumers are rejected before transformation.
No new bindings, buffers, atomics, workgroups or queue scheduling.

Diagnostic Compose intentionally replaces ordinary color publication with
RGBA16F `(steps,retries,class,1+foregroundFlag)`, with alpha 1 for no root.
All integer channels are exactly representable. Input payload, other stages
and original expected browser image remain unchanged. `qaDiagnostic` metadata
records original capture SHA and channel/class interpretation. Diagnostic
mismatches and child exit 1 are EXPECTED, never visual acceptance.

`tools/analyze-relief-counters.mjs` checks exact bounded dimensions, integer
channels, sentinels, class/budget constraints and retry consistency before
computing per-class/foreground/tail statistics. Counter images are not ordinary
screenshots, cost benchmarks, or total engine terrain-query counts.

## Reproduction And Readback

```powershell
node tools/specular-relief-counters.mjs SOURCE.airspc NEW.airspc
$env:AIR_REPLAY_REPEATS='2'
$env:AIR_REPLAY_REHEAT='0'
$env:AIR_REPLAY_DUMP_DIR='EXISTING_EMPTY_DIRECTORY'
specular-replay.exe NEW.airspc vulkan
node tools/analyze-relief-counters.mjs FILE.rgba16float 788 559
```

`native/src/bin/specular-replay.rs` now optionally dumps the EXISTING checked
unmapped output as unpadded raw RGBA16F, excluding timestamps. Default is OFF.
Directory must exist; all captureSHA/backend/repeat leaf filenames are checked
before GPU setup; `create_new` prevents overwrites/races. Existing-dump refusal
was exercised and returned before compiler/adapter/GPU output. Partial failed
writes are not silently removed or overwritten. Strict comparison remains.

New EXE SHA:
`95b09e928c1484091922c30cba3d80840c357effd2b8f4efbfe57cbfa07240b8`.
Original capture SHA:
`7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
Final diagnostic capture SHA:
`f661f672f2fced515c0b4dc197c05239e34f0c84bf226b3bcc9fb8226d9038e6`.
Earlier count-only capture a6607321... has no foreground flag; its count totals
match, but use final f661... for foreground interpretation.
Local final log `.relief-counts-foreground-vulkan-20261106.log`; readbacks in
`.air-agents/relief-counts-217-20261106/` (not shipped/portable assets).

Offline native replay build passed (existing warnings), all 22 replay unit
tests passed. New default-OFF replay of the ORIGINAL capture still produces two
canonical native hashes `6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39`
with zero nonfinite values. Original 460 browser halfword differences remain,
max 0.087890625; child exit 1 remains strict. Default log
`.relief-counts-default-replay-20261106.log`. No browser/cross-backend/full goal
acceptance, production source/default change or deployment from this diagnostic.

Independent Codex worker added 14 instrumentation tests, including reversible
injection for all three actual sources and Naga Expand+Compose validation. Its
review found whitespace/comment member accesses could bypass the scratch-field
guard; coordinator fixed this with the shared nested-comment masker and a
whitespace-aware member pattern. The final tool regenerates EXACTLY the
measured diagnostic capture SHA above. Four focused Node suites now pass
46/46, zero skips, including four analyzer negative/statistical tests. No
shader/pipeline browser quality gate is implied by these CPU checks.
Final reviewer also identified impossible completed-ray retry tuples admitted
by the analyzer's ceil bound. Completed classes now require floor(steps/2),
while exhaustion retains the ceil rule; new negative tuples reject. Actual
final readback reanalysis still gives the identical counts reported above.
