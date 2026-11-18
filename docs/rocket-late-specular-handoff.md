# Late specular → destination bank (pair migration) — boundary review

Read-only product trace; report-only. No GPU/build/deploy. Supersedes no prior reject.

## Verdict

**CONDITIONAL GO** for one narrow redirect; **NO-GO** as a general deferral or pair-first substitute.

Keep specialized **single-point first frame** (`progressiveCore` + ordinary adaptive; `preferPointPair` stays unwired — `docs/rocket-pair-bootstrap-2026-11-11.md`).

Only when a **valid camera-v4 → `point-pair-v3-v4` prepare lease is already pending** and **no active-bank specular leaf has started**, optional base specular may compile **first on the destination bank** while active stays on atmosphere-only dispatch (direct/atmosphere visible). Otherwise keep today’s active-bank `compileReflectionPasses`.

## Cause (reproduced from product callers)

| Fact | Path |
| --- | --- |
| Specular always enters **activeBank** | `rhi/webgpu-pro-pipelines.js` `compileReflectionPasses` → `compilePass(id)` (default bank) |
| Pair migrate retain-until-commit | `prepareReliefSourceCapability` / `reliefBankReady` / `commit`; see `docs/rocket-relief-core-publication.md` |
| Adaptive v3→single, v4→pair | `engine/terrain/relief-source-capability.mjs`; Rocket via `app.js` ordinaryAdaptive, **no** `preferPointPair` |
| FG specular starves pair | Live: `waitingFor=active-image` while `reflections.base=compiling` (`docs/rocket-relief-admission-live.md`, `rocket-relief-gpu-attribution.md`) |
| SpecularLighting/Expand **NE** vs pair | `docs/rocket-relief-pipeline-reuse.md` — active specular does not cache-hit destination |

Early pair-core commit while live already has specular **withdraws** reflections (`rocket-relief-core-publication.md`) — still REJECTED.

## Exact viable boundary

**Admit redirect iff all hold at first unstarted base-specular opportunity** (after `whenCorePrepared`, before any active `specular*` `pipelines`/`compilePromises`):

1. `activeBank.reliefSourceCapability === 'single-point-v3'`
2. `reliefRequested === 'point-pair-v3-v4'` with live `prepareReliefSourceCapability` consumer (schema-4 packet path, not prefer-pair)
3. `specularRequested` true, glossy/indirect still optional/separate
4. Progressive/ordinary Rocket — not pair-first bootstrap

**Then:** fold base `specular` transport into destination `ensureReliefBank` required set; suppress active `compileReflectionPasses` specular until **commit** or **fallback**. `getDispatchPlan` keeps atmosphere path on active (`hasReflectionPasses` false for specular). `commit()` only when destination mirrors core **and** that redirected specular (atomicity preserved). Never mark reflections ready from the pending bank before publish.

**Fallback (required — no unbounded deferral):** lease cancel, `reliefRequested` clear, or specular still absent when redirect precondition fails at the opportunity → immediate existing active-bank reflection compile. Do not wait for a future v4.

## Explicit NO-GO

- Specular already preparing/ready on active → never divert; never withdraw ready reflections
- Pair not yet requested when specular would start → do **not** stall for possible camera-v4
- `preferPointPair` / pair-first v3 preview → rejected (`rocket-pair-bootstrap-2026-11-11.md`)
- Commit pair core without destination specular after choosing redirect → relaxes publication atomicity
- Dual-bank specular “just in case” → repeats NE compile waste

## Minimal test / useful metric

**CPU (preferred):** fixture with pending pair lease + unstarted specular → assert specular stages enqueue on **target** bank only; active `hasReflectionPasses({skipSpecular:false})===false`; atmosphere dispatch retained; `commit` throws/blocked until target specular present; cancel lease → active compile resumes.

**Useful runtime metric (OPEN, not run):** from core-ready, time until pair `directPrepare.state=preparing` and/or `waitingFor=active-image` cleared, vs baseline FG `specularLighting` hold (`rocket-relief-gpu-attribution.md`).

## Checks / unresolved gates

| Check | Result |
| --- | --- |
| Source callers (this report) | done |
| GPU / Naga / build / visual / FPS | **not run** (forbidden) |
| Product implementation of redirect | **OPEN** |
| Live pair publish with reflections | **OPEN** |
| Browser/native 3FPS | **OPEN** |

## Changed files

- `docs/rocket-late-specular-handoff.md` (this report only)
