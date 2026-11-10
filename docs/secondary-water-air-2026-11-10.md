# Secondary Water And Air Ownership

## Confirmed Defect And Candidate Repair

The full wet Glass `continuationComposeStoredLeg` owns water attenuation for
its preceding exiting-water segment, but also permits `addPathAtmosphere` on
that same parent path. Origin correction alone does not separate the media.
For an underwater origin and a finite path of at least 50 m, the prior
candidate could add atmospheric extinction/in-scattering over water travel.

`shaders/webgpu/secondary-path-atmosphere.mjs` now detects water-capable
finite callers and derives a canonical `waterContains(origin)` exclusion in
`addSecondaryPathAtmosphereAt`. The existing atmosphere-enabled/short-path
bypass remains first. The finite parent stops at its first resolved interface;
an underwater parent belongs to water, not air. Wet sources without the
membership helper reject instead of silently admitting overlapping media.
Dry compact output remains unchanged; retained dry GPU archives still verify.
This transform remains OFF in ordinary browser/native rendering.

## Actual GPU Checks

`tools/helpers/secondary-water-air-fixture.mjs` assembles actual emitted wet
Glass Solar leaf lighting, full stored compose, canonical water attenuation,
membership and spherical atmosphere functions. It uses manually authored
private continuation records and a controlled flat water membership surface.
Opaque shading is a negative sentinel and is NOT qualified by these cases.
The reference uses unmodified canonical sky with a relocated uploaded camera;
underwater-parent reference disables atmosphere on that water-owned segment.

`tools/secondary-water-air-gpu.mjs` executes ten cases on Dawn/D3D12. Successful
owned child 15632 exited 0 in 1.017 s without validation/device errors:

- Sky escape from a different camera origin, with 0, 2 and 20 m prior water.
- Exiting primary water with its distinct preceding attenuation.
- Finite air before a water interface.
- Same-origin and atmosphere-disabled controls.
- Unsupported terminal remains black, never invented sky.
- Underwater parent excludes air, plus its atmosphere-disabled control.

Six RGB outputs change versus original; all corrected compositions match the
relocated-camera reference exactly. The independent verifier also checks the
Beer equation on eight eligible cases, including both primary Fresnel weights
and terminal weights. Buffers are poisoned before dispatch, all outputs finite,
alpha preserved. No startup or FPS improvement is inferred from probe duration.

The initial eight-case child 26500 also passed, but lacked a submerged-parent
witness; it is not the final evidence. Its files remain under
`.air-agents/secondary-water-air-20261110`. The successful ten-case source and
raw data are retained at `evidence/secondary-water-air-20261110/gpu.zip`:
36552 bytes, SHA256
`445f042c116176fd93f54a75a879a9aebf0c7b34056729e8ea85e88534151fd3`.

`tools/pack-secondary-water-air-evidence.mjs` reconstructs exact current WGSL,
frames, results and independent attenuation expectations. Tests reject both a
rehashed underwater output and removal of the medium guard with a new hash.
Focused run: 11 passed, zero skipped/failed; includes actual wet/dry Naga
validation and retained dry/Glass GPU archive verification. No new full suite
or ordinary browser image was claimed in this milestone.

```text
node --test tests/secondary-water-air-evidence.test.mjs tests/secondary-path-atmosphere.test.mjs tests/secondary-path-gpu-evidence.test.mjs tests/secondary-glass-frame-evidence.test.mjs
```

## Remaining Path-Segment Work

Read-only specialist review found these separate current limits:

- Opaque water-secondary leaves in `ray-water.js::waterSecondaryColor`, Direct
  and Specular leaf lighting lack complete finite view-air composition.
- `waterPath` is accumulated water-only metres. It cannot reconstruct multiple
  bent air intervals before/after additional wave crossings. Correct composition
  needs ordered segment ownership, not one summed atmospheric distance.
- Glass `continuationExpand` enters water expansion only for reflection policy;
  Glass transmission may treat a water hit as ordinary opaque shading instead
  of propagating its Fresnel/Snell branches.

Future changes must preserve final verified air-launch origins for SKY leaves,
apply water Beer once in Solar (not both local and Solar), and compose finite
air `T*L+S` and water `T*L` in reverse path order. EXHAUSTED/UNSUPPORTED cannot
be relabelled sky. Any new segment ABI must be shared across hosts. Do not
activate the full wet candidate or declare lake transparency/underwater views,
geometric expansion, ordinary optics, native/Metal parity or FPS accepted from
these numeric cases. Daytime ground-stars reproduction also remains OPEN.
