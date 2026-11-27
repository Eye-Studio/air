# Orbit full-glass stars — internal QA (2026-11-27)

**INTERNAL evidence only.** Single docs deliverable; **no** other repo edits, **no** shell/build/deploy, **no** production or native fix claim.

## Method limits

| Limit | Detail |
| --- | --- |
| Source | QA tree @ **`d78fe18a6`** |
| Control | **Ordinary** browser session; **no** captured frame before operator closed at **192.4 s** (**phase 33%**) |
| Diagnostics | **Separate** same-port **progressive** tab only: **`framePerf=1`** and **`progressiveCore=1`** — not merged with the ordinary control tab |
| Design | **Sequential** order/cache **uncontrolled**; **not** a matched A/B |
| Line intersection A/B | **Rejected** on **structural preflight** — **glass-expand** also changed; **no** GPU comparison from that arm |
| Scope | **Browser only**; **not** production, deploy, or native remediation |

## Chronology (progressive diagnostic tab)

| Stage | Observation |
| --- | --- |
| First geometry preview | **No** stars claim at this gate |
| After canonical core, before glass ready | Ordinary **ball** view: **grey opaque** |
| Outside tube (free view) | **Sparse** stars already; **HDR meter = 0.000100**, exposure **f ~ 1.5** |
| Final ball (capture) | Same original **tube** spawn **height 199.9 km**; **base reflections ready**; **`atmosphereReady=true`**; glossy/indirect **idle**; **dark sky** and **a few visible stars through glass**; **no** console errors at capture |

## Frame timing (progressive diagnostic tab; one view)

Rolling window **120** (HUD). **640×360** internal → **1280×720** output (`pixelScale` 2). **One** observed view — **not** a frame-time target or FPS proof.

| Metric | Median (ms) | p95 (ms) |
| --- | ---: | ---: |
| GPU total | **21.50** | **21.63** |
| Presented | **22.40** | **24.50** |

## API preparation trace (seconds; progressive tab)

Serial **application preparation wall** readings from the progressive diagnostic session — **not** isolated compiler CPU, **not** summed onset, **not** parallel GPU proof.

| Stage | Seconds |
| --- | ---: |
| (trace root) | **20.8295** |
| `directPrepare` | **92.1879** |
| `directLighting` | **64.7217** |
| queue (with direct lighting) | **30.3193** |
| `glassPrepare` | **160.3706** |
| `glassExpand` | **22.6662** |
| `glassSolarLighting` | **245.1655** |
| `glassCompose` | **80.9537** |
| `specularSolarLighting` | **262.0608** |

## Explicit non-claims

| Item | Status |
| --- | --- |
| Matched star/HDR A/B vs control | **Not run** — line-intersection preflight failed (glass-expand delta) |
| GPU parity between arms | **None** |
| Shipped default / prod behavior | **Not claimed** |
| Compiler-isolated CPU or causal prep budget | **Not claimed** |