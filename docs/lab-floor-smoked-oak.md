# Calm Lab Floor Material

`assets/lab/floor_smoked_oak.png` replaces the visually busy rustic parquet in
both browser and native texture loaders. The previous asset is retained.
The shared `ray-box-materials.js` uses a1.6m repeat (eight nominal20cm boards)
instead of the previous0.833m repeat. Light transport and reflectivity unchanged.

Created with built-in ImageGen, not downloaded material or edited old texture.
Prompt: seamless top-down PBR albedo, understated smoked European oak near
wenge, eight straight staggered plank rows, warm medium-dark brown, low-contrast
grain and subtle joints, neutral light; no knots, black dots, speckle, distressing,
highlights, perspective or text. Generation output copied into project assets.
The original generated image remains in the Codex generated_images directory.

Tests check the real PNG dimensions, both native paths, browser URL and shared
scale. Visual tiling and GPU scene acceptance are separate from those checks.
Existing explicit mip0 floor sampling remains: this asset/scale change is not
a general texture-footprint filtering or distant-detail AA implementation.

Actual ordinary Lab app85852ae711, tab1570322876: calmer floor inspected,
all shader groups ready/errors[]. User was moving; instant84FPS is not a matched
benchmark. Primary capture: .air-agents/evidence/lake-20261015/lab-smoked-oak-858.png.
Full1052total/1051PASS/1skip; build and diagnostic native Cargo/NagaPASS.
