# Rocket production relief transition — release evidence (2026-11-27)

Docs-only note. **No** runtime changes, **no** deployment, and **no** controlled proof in this delivery.

## Method limits

| Limit | Detail |
| --- | --- |
| Host | Public **airengine.tech**, revision **`fe1b408cf`**, **Rocket** scene **parked** — **no** settings, camera, or mission changes between reads |
| Design | **Sequential** observations on one posture; sky, time-of-day, and pipeline caches **uncontrolled** — **not** crossover A/B and **not** parity proof |
| Scope | Rolling HUD `framePerformance` (**120** samples), base **reflections ready** — **not** 3 FPS reproduction, **not** a global performance fix |

Render internal **640×360** at `pixelScale` **2** → display **1280×720**.

## Verified HUD totals (single tab chronology)

Relief bank / schema as reported by the public HUD (engine-driven residency, operator did not set schema flags).

| Bank | Relief schema (HUD) | GPU median (ms) | GPU p95 (ms) |
| --- | ---: | ---: | ---: |
| **`single-point-v3`** | **3** | **13.30** | **13.37** |
| **`point-pair-v3-v4`** | **4** | **20.91** | **21.82** |

## Verified HUD pass medians (schema **3** → **4** in session order)

| Pass | `single-point-v3` s3 (ms) | `point-pair-v3-v4` s4 (ms) |
| --- | ---: | ---: |
| Relief **trace** | **5.31** | **8.19** |
| **direct** tiled transport | **2.82** | **4.06** |
| **atmosphere** | **2.69** | **5.51** |
| **glass** tiled transport | **1.11** | **1.70** |
| **specular** tiled transport | **0.85** | **0.92** |

Directional cost shift toward pair schema **4** on trace, direct, atmosphere, and glass; specular delta is small.

## Production diagnostic — target-bank trace preparation

Compact production export (not loopback QA flags): target **`trace`** reached **ready** with **`queue378450.0 ms`** and **`prep9739.7 ms`** on the relief preparation timeline.

| Observation | Detail |
| --- | --- |
| First export | **`activeLeafId`**: **specularLighting**; **`waitingFor`**: **active-image** |
| Second export (**directPrepare** already running) | Base reflection family **ready**; target **trace** **completed** with **`queue378450.0 ms`** / **`prep9739.7 ms`** |

**`active-image`** here marks **foreground preparation** on the **serial shader queue** — **not** imagery download and **not** causation by a specific leaf. Do **not** read the second snapshot as base **ready** exactly at **trace** start; **directPrepare** was already in flight when that export was taken.

**Interpretation (bounded):** relief **trace** compile wait sat behind long-running reflection-pipeline work and **serial compiler queueing** — startup **trace** alone is **not** the sole wall; do **not** quantify full reflection tail or worldwide cache behavior here.

## Relation to other 2026-11-27 notes

This session is **production**, **parked Rocket**, **bank transition** (**`single-point-v3`** s3 → **`point-pair-v3-v4`** s4) with reflections **ready** before the pair read — a **different** question from internal same-bank schema studies on QA hosts.

| Claim | Status |
| --- | --- |
| Public HUD confirms higher steady GPU cost on pair schema **4** vs single schema **3** at fixed resolution with reflections ready | **Yes** (one verified tab, uncontrolled sequence) |
| Raw per-pixel or hash equality proof | **No** |
| Platform parity / relief transition **acceptance** (original goal) | **Open** |