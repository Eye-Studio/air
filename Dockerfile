FROM rust:1-bookworm AS wasm

WORKDIR /app
RUN cargo install wasm-pack --locked

COPY physics_wasm/Cargo.toml physics_wasm/Cargo.lock ./physics_wasm/
COPY physics_wasm/src ./physics_wasm/src
RUN cd physics_wasm && wasm-pack build --target web --release --out-dir ../pkg

FROM node:22-bookworm AS build
ARG AIR_BUILD_REVISION
ENV AIR_BUILD_REVISION=${AIR_BUILD_REVISION}

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY index.html styles.css ./
COPY website ./website
COPY engine ./engine
COPY env ./env
COPY rhi ./rhi
COPY rhi.js ./
COPY shaders ./shaders
COPY tools ./tools
COPY assets ./assets
COPY dzin.mp3 ./
COPY --from=wasm /app/pkg ./pkg

RUN npm run build

FROM nginx:1.27-alpine

COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80
