FROM rust:1-bookworm@sha256:e9da6f6c3ed5095fd5d33bf7cdf309830a178a8147888f1b2f76d5769bd9306c AS wasm

WORKDIR /app
RUN cargo install wasm-pack --locked

COPY physics_wasm/Cargo.toml physics_wasm/Cargo.lock ./physics_wasm/
COPY physics_wasm/src ./physics_wasm/src
RUN cd physics_wasm && wasm-pack build --target web --release --out-dir ../pkg

FROM node:22-bookworm@sha256:78bc820a7a6148e8c48731eca18dbb9b6b2c05ac4a52138479be565f2831682d AS node-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev

FROM node-deps AS terrain
# Stable source/cooker inputs only: shader and scene edits reuse this layer.
COPY engine/terrain/etopo-source.mjs engine/terrain/relief-tile.mjs ./engine/terrain/
COPY tools/cook-etopo-tiles.mjs tools/etopo-release-pack.mjs tools/prepare-etopo-release.mjs ./tools/
RUN node tools/prepare-etopo-release.mjs

FROM node-deps AS imagery
# Source catalog and recipe alone key this expensive global data preparation.
COPY engine/world/bmng-source.mjs ./engine/world/
COPY tools/acquire-bmng-global.mjs tools/cook-bmng-global.mjs tools/bmng-release-pack.mjs tools/prepare-bmng-release.mjs ./tools/
COPY assets/world/imagery/nasa-bmng-august/source-manifest.json ./assets/world/imagery/nasa-bmng-august/
RUN node tools/prepare-bmng-release.mjs && rm -r /app/assets/world/imagery/nasa-bmng-august/tiles/rows

FROM imagery AS imagery-lod
# Inherit the pinned source/base stage unchanged; derive only missing levels.
COPY engine/world/bmng-pyramid-source.mjs ./engine/world/
COPY tools/bmng-downsample.mjs tools/cook-bmng-pyramid.mjs tools/bmng-pyramid-pack.mjs tools/prepare-bmng-pyramid-release.mjs ./tools/
RUN node tools/prepare-bmng-pyramid-release.mjs && rm -r /app/assets/world/imagery/nasa-bmng-august/tiles-lod/rows

FROM node-deps AS imagery-detail
# Detailed source/recipe changes alone key these bounded photographic crops.
COPY engine/world/worldcover-source.mjs engine/world/planet-imagery-grid.mjs ./engine/world/
COPY tools/replace-file.mjs tools/immutable-asset.mjs tools/verified-cog-source.mjs tools/cook-worldcover-tile.mjs tools/prepare-worldcover-detail.mjs ./tools/
COPY assets/world/imagery/esa-worldcover-2021/annual-v2/preparation.json ./assets/world/imagery/esa-worldcover-2021/annual-v2/
RUN node tools/prepare-worldcover-detail.mjs

FROM node-deps AS build
ARG AIR_BUILD_REVISION
ENV AIR_BUILD_REVISION=${AIR_BUILD_REVISION}
COPY index.html styles.css ./
COPY website ./website
COPY engine ./engine
COPY env ./env
COPY rhi ./rhi
COPY rhi.js ./
COPY shaders ./shaders
COPY tools ./tools
COPY assets ./assets
COPY --from=terrain /app/assets/world/terrain/global/tiles-60s ./assets/world/terrain/global/tiles-60s
COPY --from=imagery /app/assets/world/imagery/nasa-bmng-august/tiles ./assets/world/imagery/nasa-bmng-august/tiles
COPY --from=imagery-lod /app/assets/world/imagery/nasa-bmng-august/tiles-lod ./assets/world/imagery/nasa-bmng-august/tiles-lod
COPY --from=imagery-detail /app/assets/world/imagery/esa-worldcover-2021/annual-v2/tiles ./assets/world/imagery/esa-worldcover-2021/annual-v2/tiles
COPY dzin.mp3 ./
COPY --from=wasm /app/pkg ./pkg

# Validate the complete package, then keep immutable geographic bytes out of
# the changing frontend layer. The final image receives them from terrain.
RUN npm run build && rm -r /app/dist/assets/world/terrain/global/tiles-60s /app/dist/assets/world/imagery/nasa-bmng-august/tiles /app/dist/assets/world/imagery/nasa-bmng-august/tiles-lod

FROM nginx:1.27-alpine@sha256:65645c7bb6a0661892a8b03b89d0743208a18dd2f3f17a54ef4b76fb8e2f2a10

COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=terrain /app/assets/world/terrain/global/tiles-60s /usr/share/nginx/html/assets/world/terrain/global/tiles-60s
COPY --from=imagery-lod /app/assets/world/imagery/nasa-bmng-august/tiles-lod /usr/share/nginx/html/assets/world/imagery/nasa-bmng-august/tiles-lod
COPY --from=build /app/dist /usr/share/nginx/html
RUN nginx -t

EXPOSE 80
