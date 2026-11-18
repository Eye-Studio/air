# Rocket single→pair pipeline reuse (source/descriptor matrix)

Ordinary dry Rocket: `reliefCurrent=single-point-v3` → requested `point-pair-v3-v4`
(`docs/rocket-gpu-context-live.md`). No product/GPU/deploy this pass.

## Cache / callers (traced)

| Piece | Path / contract |
| --- | --- |
| Banks | `rhi/webgpu-pro-pipelines.js` `bankFor(capability,clouds)` — separate pipeline maps |
| Assemble | `compilePass` → `buildRayPassWGSL` / `transportGraph` with `reliefSourceCapability` |
| Fusion gate | `pointSampleFusion`/`globalSupportStep` **only** when `single-point-v3` + dry clear |
| Cache key | `rhi/webgpu-pipeline-cache.js`: exact `code` + canonical `{entryPoint,bindGroups,constants}` |
| Bind layout | `pipelineGroupDescriptors(passId)` — **pass-keyed**, not capability-keyed |
| Publish | atomic `prepareReliefSourceCapability` commit/rollback; unchanged |

Hits skip module+pipeline create; assembly still runs to form the key
(`docs/device-session-pipeline-reuse-2026-10-29.md`).

## Equality matrix (byte source; ordinary params)

Params mirror Pro dry Rocket: `globalRelief/worldGeometry`, line lights, no clouds/water;
single uses default fusion+support; pair does not (host gates). Built via
`tests/helpers/ray-transport.mjs` + manifest builders (CPU assembly only).

| Leaf | Source sf↔pair | Bind desc | Cache today |
| --- | ---: | ---: | --- |
| `directCompose` | **EQ** (20347B) | EQ (pass) | hit if retained |
| `specularPrepare` | **EQ** (20209B) | EQ | hit |
| `specularCompose` | **EQ** (22042B) | EQ | hit |
| `trace` | NE | EQ layout | miss |
| `atmosphere` | NE | EQ layout | miss |
| `directPrepare` | NE | EQ | miss |
| `directLighting` | NE | EQ | miss |
| `directSolarVisibility` | NE | EQ | miss |
| `directSolarLighting` | NE | EQ | miss |
| `specularExpand` | NE | EQ | miss |
| `specularLighting` | NE | EQ | miss |
| `specularSolarLighting` | NE | EQ | miss |

NE function diffs (not labels): `globalReliefHeaderOk`, `globalReliefField`,
`globalReliefTraceSample`, fusion helpers, `intersectGlobalReliefDistance`,
point frame/mask (+ expand/trace `globalReliefNormal`; expand also
`globalReliefPrimaryHeight`). Markers: `singlePointReliefSource`+`pointSampleFusion`
vs `pointPairReliefSource`. Char deltas ≈ −3k (−8k expand).

## Duplicated vs intrinsic

- **Duplicated (already avoidable):** EQ trio — same code+descriptor ⇒ device
  cache hits. Matches ordinary migration `5hits` vs pair-first `0hits`
  (`docs/rocket-pair-bootstrap-2026-11-11.md`).
- **Intrinsic:** all NE leaves — distinct specialization/fusion/support graphs;
  sharing would change packet/visual semantics.

## Rejection evidence (do not retry)

- `preferPointPair` / pair-first: actor-v3 loses fusion; cost gate FAIL
  (`rocket-pair-bootstrap-2026-11-11.md`).
- Pair v3 fast-path RHI: compile/deadline REJECT
  (`point-pair-v3-fast-path-2026-11-16.md`).
- Fairness (`rocket-relief-compiler-fairness.md`) unblocks admission only; does
  not make NE sources equal.

## Recommendation

**No safe renderer change to reuse NE lighting/trace pipelines across banks.**
EQ leaves already reuse via the existing exact-source cache without touching
atomic publication. Next measured intrinsic hotspot: active-bank FG
**`specularLighting`** compile while pair `directPrepare` stays queued
(`rocket-relief-gpu-attribution.md` / live `waitingFor=active-image`); that leaf
is NE to the pair sibling, so admission fairness ≠ compile elimination.

## Checks / open gates

| Check | Result |
| --- | --- |
| CPU source equality matrix (assembly) | PASS (this report) |
| Naga / root build / GPU / visual / FPS / deploy | **not run** |
| Live pair activation / cache-hit counters on EQ trio | **OPEN** |
| Phase-matched single↔pair compile A/B | **OPEN** |
