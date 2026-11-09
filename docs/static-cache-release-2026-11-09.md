# Main-Based Static Cache And Forest Atlas Release

## Selection

Base: main09b367617. Selected cache/SVG changes from bc25aaba6 and advancing
relief/static HTTP changes from4187da646. No shader files, scene geometry,
research optics, reconstructed GI settings, native code or render defaults
are included. Character integration changes only the FBX byte acquisition
wrapper; the published character pose/rendering implementation is retained.

Methods/invariants: docs/static-model-cache-2026-11-09.md and
docs/lan-relief-progress-2026-11-09.md. Those record earlier research-tree/local
checks, not acceptance of this selected release.

Independent source review confirmed selection and found a HEAD representation
bug in the new local static server. Corrected HEAD to negotiate encoding like
GET and omit the unknown compressed length. No compressed file read is needed.
New test checks gzip/disabled-gzip/wildcard precedence for matching GET/HEAD.

## Qualification

First selected full Node run:3284 tests/3244pass/40skip/zero failures,59.287s.
Offline native gl-native check passed35.76s (58 existing warnings), after Node
completed, avoiding generated-shader races. Corrected static response tests5pass.
Final Node/build/delivery results must be recorded before claiming publication.

CacheStorage behavior and SVG raster fallback have deterministic host tests,
not ordinary browser acceptance. Mac forest recovery remains open. This is not
an Earth FPS, shader compilation, bokeh or native parity fix. Full goal remains
active with its original scope.
