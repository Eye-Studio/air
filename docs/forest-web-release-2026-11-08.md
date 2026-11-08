# Selected Forest Web Release

Base main: `7b362a2e205445e4252c172a772062271ce0b9c0`.
This is a selected browser release, not a merge of the optics research branch.

## Runtime Scope

- Adds the Forest prototype card, ordinary astronaut/free camera,624 deterministic
  low-poly trees with trunk colliders, one static mesh and smooth local fog.
- Fog extinction integrates each ray through an ellipsoid with a smooth density
  boundary. Atmosphere OFF disables it; leaving the volume does not erase fog
  seen in directions looking back through it. Dense-core100m transmission is1%.
- Forest does not load Earth imagery or relief, or synthesize an orbital ring.
  Actual orbital absence is forwarded through the shared trace/transport graph
  factories and declared independently in frame admission. Planet geometry stays.
- Lab's temporary Sun/Atmosphere/settings changes restore on exit unless the
  user explicitly edited them. Separate overview/fine relief deadlines fix the
  already-reported overview timer running into the fine-loading phase.

Only local-fog shader factories and scene-option wiring change. Main's existing
`intersectBox`, optical output, indirect lighting, shading, sky and atmosphere
factories are retained. There are no layered-DOF/aperture/optical-game imports,
new auxiliary optical passes, native changes or backend/ABI changes. Main's
default scene WGSL is exact, SHA256
`88198d1dd1fa6146eaa0079805063c36f591d50d78c29460fb44469377828ad6`.

## Selection Checks

The isolated selected tree passes3,205 Node tests with0 failures/40 opt-in skips
in56.11s. Seventy-one focused capability/RHI checks passed before the full run.
Twenty-six generated absence/fog WGSL modules passed the actual Naga validator;
this is compilation validation, not an additional GPU/image measurement.

Actual guarded Dawn D3D12 checks executed from this selected checkout:

- Six opaque-trace dispatches: removed orbital hit, identical100m planet hit,
  correct995m ordinary sphere; exit0 in2.05s with no shader/validation errors.
- Actual624-tree mesh/rigid/fog dispatch with retained raw HDR, metric/material,
  source inputs and CPU fog probes; exit0 in.88s, no errors. This isolated test
  uses synthetic local ground and is NOT ordinary browser game acceptance.

Packaging initially exposed checkout EOL conversion of retained artifacts and
an accidental dependency of the evidence decoder on a research DOF tool. Exact
artifacts were restored under `-text`, and binary16 decoding is now a small
independent tested utility. Archived shader/data hashes were not replaced.

Initial selected bundling passes in123.5s with exact verified prepared world
packs reused. The commit-specific build/delivery result is recorded separately
after verification; initial dirty build revision is not a publication receipt.

## Executed Delivery

Runtime `96478624b7fc25e353be30c59df7ce4d42dcee03` is published.
Deploy42520369034 completed SUCCESS; build128852349595/deploy128853854464
succeeded. All four geographic data preparation stages were actually CACHED.
No repeated deployment, successful-job retry or Telegram network-test card ran.

Independent trusted HTTPS verification confirmed runtime revision, landing/game
references, content-hashed bundles and all declared UI assets. Public app is
`app.b40eca3fc2.js` (1,825,944B), character module `character.23348c4bc8.js`
(1,042,978B). The Forest card is present; both SVGs return200 with image/svg+xml
and exact committed Git bytes. Local Windows SVG checkout EOLs differ from
Linux's committed bytes; verification uses actual Git blobs, not normalization.
Receipts: `docs/evidence/forest-web-release-20261108/`.

Entry: https://airengine.tech/ground/?scene=forest . This establishes delivery,
not ordinary browser GPU/image/FPS acceptance. No full-goal completion is claimed.

## Open Gates

Browser Use is unavailable, so ordinary browser image, console and FPS are NOT
claimed verified. Forest is deliberately technical low-poly art, not finished
photorealism; secondary tree shadows/reflections and shadowed volumetric
lighting remain incomplete. This release does not fix strong-defocus bokeh,
finish Earth performance or establish native/browser/mobile/XR parity. Preserve
the full active goal in `docs/platform-parity-goal.md`.
