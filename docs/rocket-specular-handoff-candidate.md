# Late specular handoff candidate (OFF by default)

Implements the narrow redirect in `docs/rocket-late-specular-handoff.md`.
Default remains active-bank `compileReflectionPasses` (baseline witness unchanged).

## Option

`createWebGPUProRenderPipelines({ lateSpecularHandoff: false })` — boolean, default **false**.

## Admit (first unstarted base-specular opportunity)

All required:

1. `lateSpecularHandoff === true`
2. `activeBank.reliefSourceCapability === 'single-point-v3'`
3. Live `prepareReliefSourceCapability('point-pair-v3-v4')` consumer (`reliefRequested` + consumers)
4. No active `specular*` `pipelines` / `compilePromises` yet

Then: compile base `specular` on the **destination** bank only (`foregroundOwned: true` so the spanning FG reflection holder cannot deadlock pair fairness), add `specular` to `requiredCloudPasses` via `lateSpecularHandoffPending`, suppress active specular until **commit** or **fallback**. Active direct/atmosphere dispatch stays intact; `hasReflectionPasses(skipSpecular:false)` stays false until publish.

## Fallback (immediate — no future deferral)

Lease cancel / consumers clear / handoff assertWanted failure → clear pending and compile specular on **active** in the same `compileReflectionPasses` call. Too-late (active specular already started) and no-pair-at-opportunity never divert. Prefer-pair / pair-first bootstrap remains unwired.

## Checks

| Check | Result |
| --- | --- |
| CPU `tests/aerial-field-host.test.mjs` baseline + enabled + cancel fallback + too-late + deterministic | run focused |
| GPU / Naga / browser / visual / FPS / deploy | **not run** |

## Open runtime gates

Live Rocket pair publish with redirected reflections; browser/native 3FPS; product host wiring of `lateSpecularHandoff`.
