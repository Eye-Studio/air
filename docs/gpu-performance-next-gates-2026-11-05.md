# Performance Investigation: Verified Boundaries

## Analytic Normal Is Not A Drop-In Optimization

Read actual `79d28579cffa29d7d4ee950080717d043edab1cc` normal implementation
receipt and current `shaders/webgpu/global-relief.js` / `point-sample-fusion.mjs`.
Kuhn independently audited the packet, coordinates, blend and filter contracts.
No shader candidate or repeated GPU experiment was started.

The v5 analytic normal differentiates a global ERP parent plus geographic ETOPO
render LOD. Its disabled v5 header, 8-float descriptor, square602-to2 grids,
absolute geographic coordinates, half-pixel registration and half-degree fade
are not the active v3 point packet/PointHeightFrame contract. V3 has its own
render-relative anchor/basis, rationalized atan2 projection, radian postings,
rectangular dimensions and cell-width blending over an existing v1/v2 parent.
An actual v3 analytic derivative would require the coordinate Jacobian and
parent/point/blend product derivatives, not just a packet adapter.

Even with a matching field, v5's one-sided bilinear derivative is not equivalent
to the current four-displaced-field, spacing-dependent finite-difference normal.
The latter is effectively filtered; replacing it can alter specular highlights
and temporal stability at knots. Existing v3 GPU seven-field comparisons retain
that finite-difference normal. The LOD image paths48eef3a43/8205d78d preserve
single-v1 finite differences, not an accepted v3 analytic normal integration.

The scoped v5 Vulkan normal gate is already complete; do not replay it or
describe it as production v3/FPS evidence. Requirements for a genuinely new
v3 method: same field/coordinate ownership, explicit filtering/normal-quality
contract, pole/knot fallback, real image/temporal checks and whole-frame cost.
This audit establishes incompatibility, not a performance fix or proof that
analytic normals cannot eventually help.

## Standard Hardware Counter Availability

Used the already installed `C:/WINDOWS/system32/vulkaninfo.exe --text` without
installing software, creating a game window, changing driver/profiling rights
or dispatching a candidate shader. Exit0, complete104548-byte text report.
Device: NVIDIA GeForce RTX3060Ti, driver617.42.0.0,287device extensions.
Neither VK_KHR_performance_query nor VK_INTEL_performance_query is advertised.
VK_KHR_pipeline_executable_properties IS advertised; its previously observed
static statistics/zero internal-representation results remain separate.

Retained local report in mobile-install-preflight:
`.vulkan-capabilities-20261105.txt`, SHA-256
`be22073146506965476ac13014e2d5a1105f1b4f786663892022cbc54b733be0`.
Do not commit the whole machine capability dump or infer general NVIDIA/Metal/
browser support from this one installed driver. The absence rules out this
standard Vulkan counter route here; it does not diagnose the expensive shader.

Khronos describes this extension's counter-query mechanism and profiling-lock
requirements in the [official extension reference](https://docs.vulkan.org/refpages/latest/refpages/source/VK_KHR_performance_query.html).
No profiling lock was acquired. No speculative performance-query wrapper was
implemented after the driver advertised no support.

The existing Nsight install/license question remains pending; no repeated
question, install, agreement acceptance, security/counter-permission change or
upload was performed. Continue from that gate for vendor hardware profiling,
not another count-only proxy or a closed cache/fission/workgroup trial.
The full goal remains active; public b6324d952 delivery is independently verified,
but enabled-feature Earth GPU/startup targets are NOT achieved.
