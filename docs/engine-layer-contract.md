# Air Layer Contract

User requirement recorded 2026-10-02. This is the target architecture, not a
claim that the current repository already enforces every boundary.

## Four Product Layers

| Layer | Inputs / Responsibilities | Outputs / Exclusions |
| --- | --- | --- |
| 3D engine | Render objects, posed meshes, materials, cameras, lights, world/environment data; video settings and effect algorithms | Rendered frame, capabilities, timings and diagnostics. No Jolt bodies, gameplay rules, scene names or DOM controls |
| Gameplay engine | Object identities, physics shapes/roles, transforms, velocities, simulation settings, input intents and time; Jolt integration, contacts, movement and animation state | Simulation snapshot and events from which render data is built. No GPU resource ownership or host-specific input APIs |
| World | Celestial bodies, reference frames, geospatial layers, terrain/imagery providers, body-fixed locations, simulation epoch and future ephemerides | World snapshots, local terrain/collider descriptions and environment data via gameplay/render ports. No game rules, device handles or DOM/network implementation |
| Game | Scene/level definitions, entities, mechanics, player policy, asset references and authored defaults | Configures simulation and builds render descriptions. Assets include cooked models, textures, animations and materials; no second per-platform game implementation |

The game uses the world and gameplay services and composes their snapshots for
the 3D engine. World owns domain data and coordinates; it requests generic
simulation through gameplay ports, rather than embedding Jolt or invoking GPU
draws. Dependency direction is game -> world -> gameplay -> common services;
rendering is an independent consumer of descriptions, not a simulation clock.
Neither gameplay nor rendering imports this game's concrete world or scenes.
The gameplay engine does
not need a renderer to step; the renderer does not need a physics solver to draw.
A render object's identity can refer to a simulation entity, but render data
must not contain live solver pointers. Static visual-only entities need no Jolt
body. Do not confuse the gameplay engine with this game's authored mechanics.

GPU use does not make simulation part of the renderer. Fluid physics owns its
solver state and compute schedule; a shared compute/RHI service provides GPU
execution independent of drawing. The renderer consumes fluid surfaces/media
for reflection, refraction and caustics. Support headless GPU simulation without
requiring a render camera or presented frame. See `docs/water-system-contract.md`.

## Host And Backend Boundary

Browser, Windows, Apple and authorized console hosts provide window/surface,
input collection, clocks, filesystem/network asset access, audio, persistence
and lifecycle. Graphics adapters own API/device resources and presentation.
Translate host events into common input intents; do not move movement equations
or scene factories into platform UI callbacks.

Common code owns scene/data schemas, units, simulation behavior, asset formats,
render equations/pass contracts and video-setting semantics. Backend capability
queries determine available implementations, not different gameplay rules.
Video settings belong to the renderer contract; menus, saved preferences and
platform controls are adapters over that contract. Physics settings are separate.
An unavailable effect needs an explicit capability/result, not silent omission.

WGSL assembly/export is an existing sharing mechanism, not proof that all host
implementations are universal. For duplicated JS/Rust behavior, choose an actual
shared executable module or generated source/data contract with cross-host
reference tests; schemas alone cannot guarantee identical simulation. Do not
promise one arbitrary source language runs unchanged on every target.

Metal is a graphics backend; MetalFX is an optional reconstruction adapter with
explicit color/depth/motion/jitter/exposure/history-reset inputs. PlayStation
requires authorized SDK/toolchain/hardware; desktop Vulkan is not a console port.

## Migration And Acceptance

Planetary relief acquisition/residency now has a shared engine implementation
and an explicit terrain-stream construction port; browser facade and standalone
tools consume it. See docs/planet-relief-host-ports-2026-10-28.md. This removes
the engine-to-browser dependency but does not make Rust execute ES modules;
native executable/data integration remains required rather than a second port
of the algorithms or a fixed-region snapshot presented as global streaming.

Existing boundaries include `engine/game/frame-packet.js`, scene factories and
`native/tools/export-scenes.mjs`, shared WGSL composition, browser physics facade
and native physics adapters. `env/browser/app.js` and native host loops still
need auditing for mixed game, simulation, rendering and platform responsibilities.
Names and directory placement alone do not prove separation.

- Trace each change's inputs, outputs and dependencies before moving files.
- Keep asset cooking outside frame-time platform hosts; preserve authored data.
- Test simulation without rendering and renderer input without Jolt/DOM.
- Compare shared scene, settings and input sequences across hosts, then validate
  images, GPU errors and measured frame costs on actual supported backends.
- Track migration gaps and unavailable hardware in `docs/platform-parity-goal.md`.
  Do not close parity from exports, compilation or a reduced native scene viewer.

World/geospatial and future celestial-motion contracts are maintained in
`docs/world-geospatial.md` and `skills/air-geospatial/SKILL.md`. Earth-Sun orbit,
Moon and body spin are requested future capabilities, not implemented ephemerides.
