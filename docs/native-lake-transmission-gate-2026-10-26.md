# Production Lake Transmission GPU Gate

## Scope And Method

`native/src/gfx/lake_optics_gpu_tests.rs`, registered under `pro_frame`, runs
the actual WorldWater trace/Direct/Glass/Specular/atmosphere/output graph. It
imports the authored Lake terrain and water packets, creates a camera-relative
view from their rotated frame, and encodes the ordinary immutable origin rebase.
Only the scene objects are replaced with a controlled emissive sphere. Sun,
atmosphere, AA, aperture and glow are disabled to isolate medium transmission.
This is a controlled GPU semantic test, not an ordinary game image/FPS test.

Two camera directions: air above water looking down at a submerged emitter;
water below the surface looking upward at an emitter in air. Both are near
normal incidence, not grazing/storm/shoreline or total internal reflection.
Each direction runs five cases:

- Disabled water: a dry visibility control.
- Enabled water: an actual water primary hit must precede the emitter.
- Reflections disabled: transmission must remain identical to enabled case.
- Zero absorption: transmitted intensity must increase.
- Emitter removed: transmitted image must disappear, ruling out unrelated sky.

The test reads real primary G-buffer water flags and all33x25 final RGBA16F
pixels. It checks finite output, nonzero transmission with attenuation, stronger
red than blue absorption, exact reflection-toggle independence, and both
omission controls. No lighting/query functions are stubbed. Existing GPU test
readback helpers are reused, not another production renderer or water formula.

## Executed Evidence

Explicit `native_lake_transmission_gpu -- --ignored --nocapture`, with
`AIR_GPU_BACKEND=dx12` and SDK DXC, then `AIR_GPU_BACKEND=vulkan` (no DXC env).
RTX3060Ti on both. DX12 PASS38.76s, Vulkan PASS54.79s including pipeline creation;
these are NOT per-frame times or universal compilation guarantees.

Above-water center dry RGB: `[2,1.2792969,0.63964844]`; wet:
`[1.0429688,1.1054688,0.5991211]`. Underwater center wet:
`[0.97265625,1.0898438,0.5961914]`. Reflections-off results are exactly the same
as wet for each camera. Zero absorption: `[1.9589844,1.2539063,0.6269531]`;
omitted emitter: `[0,0,0]`. All ten center RGBA lines match between backends.
No GPU validation errors. All8250 output RGBA pixels/backend are finite; this
does not assert full-image bitwise backend equality.

Logs `.air-agents/native-lake-optics-controls-{dx12,vulkan}.log`.
Regular native suite after integration:87PASS18ignored, zero failures.
All-target CheckOnly also PASS (1.12s).
No production shader change, GUI restart, browser tab or server change.

## What This Rules Out And What Remains

The near-normal production path is not categorically opaque, and turning off
UI reflections does not remove its transmission. Do not rewrite Fresnel/Beer
or add a fake transparent plane to fix those un-reproduced claims.

Source audit confirms separate limitations still present: the primary legacy
`intersectWaterSurface` wrapper maps non-HIT status to miss; secondary child
wave intersections exhaust a bounded expansion and contribute no radiance.
These are NOT proved causes of the initial bright surface image by this test.
Wrong-medium launch is also not newly demonstrated; older diagnostic findings
must not be assumed current after the documented path-tolerance repair.

Next capture near-horizon/storm/underwater ordinary views and connect observed
missing contributions to an explicit status before changing geometry/transport.
Breaking crests/foam/spray, caustics, optical completeness, FPS/fast startup,
native/browser visual parity and the full original goal remain unfinished.

Cursor read-only audit `ddb1d6f3` completed124.205s, exit0, no changed files or
scope violations. Coordinator reviewed the source distinctions and independently
ran this GPU gate. No paid retry or extra Codex assignment merely for a ratio.
