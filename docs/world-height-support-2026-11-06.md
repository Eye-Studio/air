# World And Ray Support For Composed Heights

## Status

Numerical QA preparation, not a production acceleration structure. Source-grid
hierarchies can now be queried from an explicit render-space box or ray segment,
including coarse/fine geography, actor/camera grids, blend belts and v4 moat
composition. Selected actual Vulkan and DX12 field samples remain inside the
computed bounds. No ray is rejected in the game, no performance gain is claimed,
and no deployment follows this change. Full original goal remains open.

Every world-support query result explicitly retains `mappingCertificate=false`,
`portableWgslCertificate=false`, `frameCoherenceCertificate=false`,
`canRejectRay=false`, and `published=false`. Numerical padding and sampled
containment are not a portable proof of WGSL built-ins/rounding/world support.

## Implementation

- `tools/point-grid-support.mjs`: interval dot/projection through the canonical
  point-frame correction and atan2 mapping. Clip source support, bound smooth
  blend weights and actor moat; uncertain horizons/denominators widen to whole
  source support, never guessed exclusivity. Wholly absent sources retain zero
  weight. Freeze copied descriptors; no source/argument aliases.
- `tools/world-height-support.mjs`: owned source snapshot plus explicit F32
  body/camera frame. Map geography into periodic coarse support with polar
  continuation, fine regional support using canonical `coordinate*60+0.5`, and
  point-grid support. Query actual source indexes and compose complete v3/v4
  height intervals, including additive camera-minus-parent times moat. A raw
  source extrema union is not substituted for that composition.
- `tools/ray-radial-support.mjs`: retain correlation along a ray. Normalize its
  parameter to [0,1], bound coefficients of
  `N=h*(2R+h)+dot(tangent,tangent)=A*u*u+B*u+C`, evaluate endpoint/vertex bounds,
  then the increasing rationalized altitude map. This avoids treating correlated
  coordinates as independent box diagonals. Negative/central paths and nonunit
  directions are tested. Overflow/invalid input fails closed; flags stay false.
- `tools/captured-world-height-support.mjs`: exact original217 admission and one
  private byte copy for hashing, relief decode and frame extraction. Derive actual
  `FrameUniforms` vec4 layout, not guessed member offsets. Shared-backed input
  is rejected before hashing. The frame digest is eight little-endian F32 words
  (radius, height, camera xyz, body xyz), preserving signed zero, not JSON equality.

Frame radius must match the point sources. The explicit frame and query bounds
are copied/frozen. Source logical SHA and frame SHA accompany every result.
The generic caller still owns physical render-origin/body coherence: its
certificate is explicitly false. The captured adapter gets both from one admitted
capture but does not turn that into a universal production frame owner.

## Concrete Difference

Retained217 camera height=370m, radius=6371000m, camera=[0,0,0], body center=
[0,-2489465,-5864888.5]. A two-kilometre near-tangent north segment, beginning
two metres along local up, gives this numerical-model comparison:

| Query | Radial altitude range m | Complete field range m |
| --- | ---: | ---: |
| Enclosing world box | [-347.372752,1091.974279] | [-688.831493,751.998815] |
| Correlated ray segment | [371.999991,372.313913] | [30.541251,32.338449] |

Both use the same source support and composed height range
[339.975464,341.458740]. The box is unresolved; the ray is positive **only in the
numerical model**. The example is frame-anchored synthetic geometry using real
captured source data, not a claimed dump of an actual renderer Solar ray.

A one-metre half-extent camera box yields height
[340.872253,341.362549], field [27.325875,30.439326]. Work-budget exhaustion
uses global source extrema, not partial traversal results. No indexing work
here runs per ordinary game frame.

## Selected GPU Containment

`tools/world-support-gpu-capture.mjs` preserves all original input/output resource
bytes and the first four stage definitions. Diagnostic Compose reuses the actual
Solar module's `globalReliefField` closure; only entry/publication changes. Its
storage-access metadata/schedule explicitly match the copied module. CPU interval
endpoints are rounded outward to F32. Cases are three boxes (half extents 1,10,
1000m) and a two-kilometre near-tangent F32 ray.

The shader compares F32 field against bounds BEFORE RGBA16F publication. Channels
are field-for-display, case index, exact 0/1 containment flag, and publication
sentinel. The analyzer does not compare rounded half-float field values with bounds.
It checks extent, field finiteness, exact case order, flags and sentinel. Zero
escapes without enough samples is explicitly insufficient: `coverageComplete`
and `selectionContained` remain false. There are 35937 distinct box-grid parameter
positions and 65537 ray parameters; repeated checks are not extra unique samples.

Final RTX3060Ti replay, same EXE, two draws/backend:

| Backend/control | Checks per case per draw | Escapes by case |
| --- | ---: | ---: |
| Vulkan | 110123 | [0,0,0,0] |
| DX12/DXC | 110123 | [0,0,0,0] |
| Vulkan, first bound deliberately [0,0] | 110123 | [110123,0,0,0] |

Both positive backends/repetitions have identical diagnostic output SHA; negative
control repetitions also match. All values are finite. These diagnostic colors
intentionally differ from the original browser frame, so strict replay exits 1.
This is observer sensitivity and bounded F32 sampling, not ordinary image/FPS
acceptance. Neither replay timing nor CPU preparation time is a speedup result.

## Verification And Open Gates

46 tests pass, zero skips on this host: point support, correlated radial support,
world composition, GPU observer, captured hierarchy, source hierarchy, interval
composition. This includes dense v3/v4 blends/moats, actual fine-grid boundaries
and half-cell origin, seams/poles, negative/interior/rotated frames, nonunit rays,
immutable snapshots, forged frames, work fallback, shared-input rejection and
signed-zero identity. GPU artifacts/capture cases explicitly skip elsewhere if
their original fixtures are unavailable. Independent worker authored point/radial
modules/tests and reviewed integration/observer.

Review caught two issues that were corrected: shared capture bytes could race
the SHA/frame decode, and a 1x1 observer image could report zero escapes with no
coverage of other cases. Explicit non-shared private ownership and coverage flags
plus regression tests now cover these. No runtime settings, profiler, driver,
clock, security or GPU-counter change; no paid Cursor retry. Counter restoration
requested earlier remains pending at the user's choice.

Still required: portable F32/trigonometric/source-coverage bounds, complete physical
frame/generation ownership, other packet cohorts (standalone v1/v2 and unsupported
parents), atlas replacement-patch integration, actual spatial-node/GPU publication
and amortized traversal, ordinary browser/native quality and whole-frame cost.
Do not insert this per-ray CPU query into the game or rebrand flags as certificates.

## Reproduction

```powershell
node tools/captured-world-height-support.mjs SOURCE.airspc
node tools/world-support-gpu-capture.mjs SOURCE.airspc NEW.airspc
node tools/world-support-gpu-capture.mjs SOURCE.airspc NEGATIVE.airspc --invalid-bound
node tools/world-support-gpu-capture.mjs --analyze FILE.rgba16float 788 559
```

Source capture: `7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`.
Logical relief: `70b80009de9ca202cc051dba709e16d6a4b9b78be9909ee6172932cd5c7d2b2d`.
Binary frame: `71a9749136bb19c9b00268b1e6020f3eefad59d4681aaaa597ed81174fa8f657`.
Final positive capture: `269885e30c60534f313228cb4715d4eb1204f87fc51f70664c37fe79f5b918c1`.
Final negative capture: `7be6176fba70dd837c634be4e4d65d41da45f446bcf46f27419fa8a43bb0d59c`.
Positive output: `8bb6f9d48bfafff7d5ea40ab983eff73f175f6b982bc9bcea52bd2fe6e07ecc0`.
Negative output: `e18279de2bbf9f1c71d83fdf030074c27f2007b2829865ff31d35dd301eafd17`.
Replay EXE: `264770a8286b80ee756e0513354f008d252549b2455772868ac59c85a20997fd`.

Final local readbacks `.air-agents/world-support-gpu-final-{vulkan,dx12}-217-20261106/`
and `world-support-gpu-negative-final-vulkan-217-20261106/`; logs have matching
`.world-support-gpu[-negative]-final-BACKEND-20261106.log` names. Initial frame
fingerprint was JSON-derived; final captures use binary identity and were rerun.
Shader/resource bytes are identical across that metadata-only fingerprint change.
Actual Naga and Vulkan/DX12 pipeline/dispatch checks passed. No general build,
Browser Use visual validation, production activation or deployment claimed.
