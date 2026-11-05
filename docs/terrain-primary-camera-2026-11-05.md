# Canonical Primary Camera Geometry Gate

## Method

The analytic terrain factory now optionally consumes the ACTUAL emitted
proScreenUv/proCameraRay functions, selected through the existing WGSL closure
selector. No second camera formula is used in that mode. Only uniform binding
0 is relocated to2; the original functions remain byte-identical. Default
projection-inverse mode retains its entire original emitted WGSL.

Fixture helper tools/terrain-canonical-camera.mjs derives the current496byte
FrameUniforms layout from emitted vec4 member order and fails closed on another
ABI. Camera-relative position stays zero; original WGSL normalizes each supplied
basis vector. Host validation rejects subnormal squared lengths and a singular
normalized joint basis, preserving valid scaled vectors and either handedness.
This is a fixture helper, not ordinary browser/native host wiring.

The existing test-only native probe optionally binds camera_uniforms at binding2
for fragments. Naga's actual uniform Struct.span determines exact input byte
size; missing, wrong-size, nonfinite or wrong-mode payloads reject before GPU.
Buffers remain owned through readback. Every new report contains inputSha256 of
the EXACT parsed file bytes, including geometry, both uniforms and all controls.
Adding this field changes report JSON, not old-mode GPU output words.

## Actual RTX3060Ti/Vulkan617.42 Evidence

Two64x24-target plans use the same real8x8-cell crop. They cover all five actual
coverage phases,32x24-eye viewports, a right eye at x32, moved/rolled camera,
wrong-eye uniform control and exact restored right eye. Same1e-4m distance and
2e-4normal allowances, exact dyadic nearest SETS rather than arbitrary edge
normal selection:

| Check | Result |
| --- | ---: |
| Positive pixels | 5376 |
| Missing/failed positive hits | 0 |
| Writes outside active eye | 0 |
| Wrong-eye control failures | 768/768 |
| Maximum metric distance error | 5.030763e-6m |
| Maximum normal-vector error | 1.146919e-7 |
| Restored right-eye words | Exact |

Initial reports lacked input digests. Independent review exposed that an old
passing report could then be assigned altered camera-only inputs. Those reports
are retained as UNBOUND history and now reject. Bound reports were generated
by the updated executable; all eight output hashes remain identical to the
unbound runs. Current tests reconstruct both complete plans byte-exactly,
pin raw hashes, demand inputSha256, and reject camera-only plan mutations,
omitted views, poisoned hits, eye leakage and inert negative controls without
letting restore mismatch hide them. Native16unit tests/build and focused14Node
checks including Naga PASS. Full Node terminal3629PASS24skip0fail (199.6265s).
Updated probe also reran old no-camera analytic mode with exact original words.

Raw compressed plans/reports: docs/evidence/terrain-primary-camera-*.json.gz.
Use bound-report-0/1 for acceptance; unbound report-0/1 are diagnostic only.
Reproduction: createTerrainPrimaryCameraFixture(), write both plans to NEW
absolute paths, run indexed-terrain-probe, then analyzeTerrainPrimaryCamera().
Readback tests document exact SHA pins and reproduce analysis without a GPU.

## Open Boundaries

canonicalBodyOwnershipAccepted stays FALSE. This does not prove canonical F32
DDA tie order, global/root masking, raw bodyDistance, competing characters/boxes,
materials, ordinary render-graph integration, DOF lens origins, native legacy
fragment Y convention, browser/Metal execution or full-frame cost. Source reuse
is not proof that different driver stages produce bit-identical camera rays.
No runtime/default/deployment or FPS claim. Full Earth/startup/product goal OPEN.

One bounded Codex worker authored/reviewed the camera helper. Coordinator owned
shader/native/fixture integration, fixed review findings and ran all actual GPU,
negative, recovery and build checks. No paid Cursor retry; worker closed.
