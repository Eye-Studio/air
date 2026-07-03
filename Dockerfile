FROM rust:1-bookworm AS wasm

WORKDIR /app
RUN cargo install wasm-pack --locked

COPY physics_wasm/Cargo.toml physics_wasm/Cargo.lock ./physics_wasm/
COPY physics_wasm/src ./physics_wasm/src
RUN cd physics_wasm && wasm-pack build --target web --release --out-dir ../pkg

FROM nginx:1.27-alpine

COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
WORKDIR /usr/share/nginx/html

COPY . .
RUN rm -rf Dockerfile deploy physics_wasm node_modules pkg
COPY --from=wasm /app/pkg ./pkg

EXPOSE 80
