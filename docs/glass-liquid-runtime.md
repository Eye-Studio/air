# Shared Glass Liquid Runtime Foundation

`engine/game/glass-liquid-scene.mjs` authors one local glass vessel, its initial
483-particle seed, density settings, a 29,791-node surface grid and inspection
camera. Geometry and seed are constructed directly in solver-local meters.
The separate f64 world origin is metadata; adding small offsets to an
astronomical anchor before subtracting it would lose the requested precision.
The finite vessel dimensions are canonical f32 values for both collision and
future rendering. Runtime rejects packet dimensions that differ from them.

`rhi/glass-liquid-runtime.mjs` creates the real shared fluid and surface owners.
Initialization uploads the seed once and reconstructs from committed GPU
positions. submitFrame accepts an authored continuous packet list, runs one
root fluid transaction, then reconstructs from its live position/vessel buffers
on the same queue. Normal operation does not read particles back or upload
the population each frame. Host control/authoritative-pose feedback scheduling
is not implemented by this packet-level API.

The surface packet owns its coherent render pose/time. The optional 48-byte
read-only vessel input uses surface binding8 (eight storage bindings total).
Uniform options.y enables pose metadata exactly with0/1. When enabled, header1.z
is1 and headers4..6 contain position/quaternion/compensated clock; header7 is0.
All pose values, normalization, local range and bounded nonnegative clock must
validate before publication. Scalar and pose rollback together after any field
failure. Disabled metadata retains the old zero-reserved-header behavior.

Renderer must use pose from the field header, NOT the fluid owner's current
vessel handle. Physics can advance while reconstruction rejects; that leaves
the previous coherent render pair and an explicit field failure. This is a
render transaction, not atomic physics-plus-surface publication. Host must show
that failure and handle recovery; frozen rendering is not successful simulation
or invisible-water acceptance. Field-domain changes for spills remain absent.

Fluid fence rejection now retains submitted uniforms and persistent buffers;
only a confirmed later fence or actual device-loss signal retires them.
Composed disposal rejects on failure, keeps ownership and permits a later retry.

## Evidence, 2026-10-02

Actual shared WGSL surface execution passed20Vulkan cases on RTX3060Ti617.14:
the prior fourteen scalar/rollback cases, coherent translated/rotated pose,
invalid quaternion, short pose, invalid clock, field-budget pose rollback and
the full authored483-particle/29,791-node scene seed. Whole field and metadata
were compared with the independent CPU oracle. Maximum scalar error4.8803e-7,
gradient error5.5112e-5. Run the fixture tool with --scene to include that seed.

Mock composed-owner tests check real host ownership code and queue ordering,
GPU endpoint identity, optional pose binding, shape mismatch before submission,
large-origin seed agreement and asynchronous disposal failure/retry. They do
not execute a composed fluid-plus-field GPU frame. That runtime GPU witness,
actual renderer bindings, finite glass/water optical transport, host controls,
menu entry, images and measured frame cost remain delivery gates.

There is still no usable glass-liquid menu scene. Do not describe this authored
definition/runtime module as a delivered interactive scene or as new visible
behavior in either running host.
