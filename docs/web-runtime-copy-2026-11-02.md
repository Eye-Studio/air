# Portable Runtime Asset Copy

## Cause And Implementation

The ordinary observer candidate's npm build previously failed while fs.cp
attempted to recreate an asset-store junction inside dist (Windows EPERM).
Copying developer links also makes a distribution dependent on that checkout.
This was packaging, not shader compilation or the Earth FPS bottleneck.

tools/copy-web-runtime-input.mjs materializes bytes using dereference:true.
tools/build.mjs retains the existing includeReleaseAsset logical-path filter.
Only two explicitly declared DIRECTORY links are admitted: verified ETOPO
tiles-60s and BMNG tiles-lod. Other included links, including nested links and
cycles inside a declared donor, fail closed. Excluded paths are never copied.
File links are not admitted. Missing required roots and copy/filter/permission
errors propagate; only missing optional inputs return false. stat rather than
access detects dangling Windows junction roots consistently.

Independent Codex reviewer Sartre identified that an initial blanket dereference
could include private files through an unexpected assets/misc/private junction.
The default-deny declaration guard and actual .env negative test address it.
The real release-filter test also excludes unlisted/raw files inside a declared
pack. Review did not execute tests or independently re-review the final guard.
No link deletion/replacement, security setting change or approval bypass.

The helper is part of the production tool import closure. Its exact workflow
path is listed in .github/workflows/deploy.yml; tools/** remains excluded so
research probes do not trigger deployment.

## Candidate Evidence

17focused copy/provenance checks PASS, no skips. Actual Windows junctions,
independent binary bytes, donor mutation, logical filter addressing, secret
link rejection, real release exclusions, nested cycles, dangling roots and
copy/filter failures covered. First full run exposed the missing deploy trigger;
that path was added rather than weakening the closure test. Final2866checks:
2835PASS31skip0fail71.742s. Skips are not native/GPU acceptance.

Actual npm run build PASS117.1s on candidate e2090337+these edits, dirty metadata
explicit. Includes complete prepared data verification and asset packaging.
App0f05b0d4f7/character3a4ffd4548/stylesbe87. Not a clean release tree yet.
Actual output SHA validation:2592ETOPO tiles/945686016B,43688BMNG pyramid files/
967641715B; complete dist79959files/2789120438B/914directories, ZERO links.
Audit walks lstat before recursion and rejects links; raw report and logs in
docs/evidence/web-runtime-copy-2026-11-02/. This verifies the real output,
not merely a mock copy call or original donor metadata.

No shaders, game data, physics or native source changed by this fix. The current
workbench also includes the separately tracked local observer candidate; isolate
the copy commit onto main before release checks. Main/public delivery and clean
release gates must be recorded separately. This is NOT an FPS/visual fix or
completion of the engine goal; actual reflection geometry/sky cost stays open.
