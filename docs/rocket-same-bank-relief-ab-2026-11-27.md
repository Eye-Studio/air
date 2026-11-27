# Rocket same-bank relief schema A/B — internal (2026-11-27)

Independent sequential browser observations on **`origin/main` @ `fe1b408cf`** with a **QA-only `app.js` patch** (not a flags-only clean tree) — no production default, settings, deploy, or fix claim in this note. Published medians below were **measured on airengine.tech**, not a prod-style fixture tab.

## Limits

| Limit | Detail |
| --- | --- |
| Design | **Sequential** schema **4** then **3** on one tab; driver/cache and warm state **not** crossover-controlled |
| Parity | **No** per-window clock sync, **no** pixel/hash equality proof between arms |
| Scope | **Not** Method-3 FPS proof, **not** a performance fix, **not** causality for whole-scene prod deltas |

## Host and session invariants (both arms)

| Field | Value |
| --- | --- |
| GPU | NVIDIA GeForce **RTX 3060 Ti** |
| Render / display | **640×360** internal @ `pixelScale` **2** → **1280×720** |
| Relief bank | **`point-pair-v3-v4`** unchanged across arms |
| Physics / imagery | Jolt and NASA BMNG **4/4** |
| Reflections | **Ready** |
| Samples | `framePerformance` rolling window **120** observed in HUD per arm (not a paired export pull) |

## Session posture (engine-driven schema)

The engine **selects and publishes schema 4** when **camera point residency** is active; schema **3** is the actor-point-only phase in the same bank. The operator **only observes the HUD** — **never** sets `viewReliefSchema`. Ordinary URLs unchanged aside from the QA patch bundle on this SHA.

```text
scene=rocket&framePerf=1&gpuPassPerf=1&reliefSourceCohorts=1&reliefPointPair=1
```

For schema **4**, keep this query string unchanged. For schema **3** on the same **`point-pair-v3-v4`** bank, append **`qaRocketActorPointOnly=1`**. On the third arm, set **`reliefPointPair=0`** in place of **`reliefPointPair=1`** (do not duplicate the key). These adjustments are **URL flags only**; the operator does not edit the packet or **`viewReliefSchema`**.

## Observed medians — total frame (ms)

Chronology: **schema 4 first**, then **schema 3**.

| Phase | Relief schema (HUD) | Median | p95 |
| --- | ---: | ---: | ---: |
| 1st | **4** (actor + camera) | **17.96** | **21.30** |
| 2nd | **3** (actor point only) | **16.38** | **18.48** |

## Observed medians — GPU passes (ms; 4 → 3)

| Pass | Schema 4 median | Schema 3 median | Notes |
| --- | ---: | ---: | --- |
| `direct-tiled-light-transport` | **3.41** | **2.95** | |
| `glass-tiled-light-transport` | **1.70** | **1.70** | |
| `specular-tiled-light-transport` | **0.92** | **0.92** | |
| `relief-trace` (label in HUD) | **5.90** (p95 **9.24**) | **6.16** (p95 **8.26**) | Median down on 4 vs 3; **p95 up** on 4 |
| Present / composite (HUD) | **18.75** | **16.95** | |

## Separate loopback snapshot (not same session)

Ordinary **WorldCover** loopback tab: **no Sentinel**, relief **`single-point-v3`** median **~11.86** ms vs **`point-pair-v3-v4`** **~18.55** ms — **bank swap**, not controlled same-bank schema A/B; **no** full delta causality claimed here.

## Third run — final (pending)

Third **sequential** pass on the same QA posture: **`single-point-v3`** bank, relief schema **3** (actor point only) only — **not** a re-run of schema 4 on this bank in-session. Host invariants match §Host and session invariants (**640×360**, NASA BMNG **4/4**, Jolt **ready**, reflections **ready**); `framePerformance` window **120** per HUD read.

### Third run — `single-point-v3` schema 3 (actor only)

| Metric | Median (ms) | p95 (ms) |
| --- | ---: | ---: |
| GPU total (HUD) | **12.78** | **12.85** |
| Present / composite (HUD) | **12.80** | **13.91** |
| `relief-trace` | **5.31** | **5.37** |
| `direct-tiled-light-transport` | **2.36** | **2.36** |
| `glass-tiled-light-transport` | **1.11** | **1.11** |
| `specular-tiled-light-transport` | **0.79** | **0.79** |

### Same sequential session — `point-pair-v3-v4` (earlier phases in this doc)

| Relief schema (HUD) | Median GPU / frame (ms) | Δ vs single `single-point-v3` s3 |
| --- | ---: | ---: |
| **3** (actor point only) | **16.38** | **+3.60** |
| **4** (actor + camera) | **17.96** | **+5.18** (vs single s3); **+1.58** vs pair s3 |

### Directional attribution (scoped)

Within this **one-tab sequential** setup only — schema 4 then schema 3 on **`point-pair-v3-v4`**, then observed **`single-point-v3`** schema **3** without a controlled bank swap in the same run — the single-bank schema-3 GPU median sits **~3.6 ms** below the pair-bank schema-3 median and **~5.2 ms** below pair schema **4**. Pass medians move in the same direction on **`relief-trace`** and **`direct-tiled-light-transport`** relative to the pair schema-3 row in §Observed medians — GPU passes. **No** synchronized wall clocks or rendered images between arms; **no** claim that schema **4** vs **3** **activates** extra work or **causes** a specific prod **3 FPS** delta. **Do not** treat this block as completed acceptance or as a flags-only clean-tree measurement.
