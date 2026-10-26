FROM rust:1-bookworm AS wasm

WORKDIR /app
RUN cargo install wasm-pack --locked

COPY physics_wasm/Cargo.toml physics_wasm/Cargo.lock ./physics_wasm/
COPY physics_wasm/src ./physics_wasm/src
RUN cd physics_wasm && wasm-pack build --target web --release --out-dir ../pkg

FROM node:22-bookworm AS node-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev

FROM node-deps AS terrain
# Stable source/cooker inputs only: shader and scene edits reuse this layer.
COPY engine/terrain/etopo-source.mjs engine/terrain/relief-tile.mjs ./engine/terrain/
COPY tools/cook-etopo-tiles.mjs tools/etopo-release-pack.mjs tools/prepare-etopo-release.mjs ./tools/
RUN node tools/prepare-etopo-release.mjs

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
COPY dzin.mp3 ./
COPY --from=wasm /app/pkg ./pkg

# Validate the complete package, then keep immutable geographic bytes out of
# the changing frontend layer. The final image receives them from terrain.
RUN npm run build && rm -r /app/dist/assets/world/terrain/global/tiles-60s

FROM nginx:1.27-alpine

COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=terrain /app/assets/world/terrain/global/tiles-60s /usr/share/nginx/html/assets/world/terrain/global/tiles-60s
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80
