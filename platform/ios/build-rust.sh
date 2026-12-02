#!/bin/sh
set -eu
export PATH="${HOME}/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:${PATH}"
ROOT=$(cd "${PROJECT_DIR}/../.." && pwd)
case "${PLATFORM_NAME}" in
  iphoneos) TARGET=aarch64-apple-ios; CLANG_TARGET=arm64-apple-ios16.0 ;;
  iphonesimulator) TARGET=aarch64-apple-ios-sim; CLANG_TARGET=arm64-apple-ios16.0-simulator ;;
  *) echo "Unsupported platform: ${PLATFORM_NAME}" >&2; exit 1 ;;
esac
export IPHONEOS_DEPLOYMENT_TARGET=16.0
export LIBCLANG_PATH="$(xcode-select -p)/Toolchains/XcodeDefault.xctoolchain/usr/lib"

if [ -z "${SDKROOT:-}" ]; then
  echo "build-rust.sh: SDKROOT must be set by Xcode" >&2
  exit 1
fi
# Quoted sysroot for bindgen when SDK paths contain spaces.
export BINDGEN_EXTRA_CLANG_ARGS="--target=${CLANG_TARGET} -isysroot=\"${SDKROOT}\""

OUT="${PROJECT_DIR}/build/${PLATFORM_NAME}"
mkdir -p "${OUT}/lib"
cd "${ROOT}"

resolve_cargo_target_dir() {
  cargo metadata --locked --no-deps --format-version 1 --manifest-path native/Cargo.toml \
    | node -e "let b='';process.stdin.on('data',c=>b+=c);process.stdin.on('end',()=>{const m=JSON.parse(b);if(typeof m.target_directory!=='string'||!m.target_directory)process.exit(2);process.stdout.write(m.target_directory)})"
}

if [ "${CONFIGURATION}" = Release ]; then
  cargo build --release --locked --manifest-path native/Cargo.toml --target "${TARGET}" --lib --features native-jolt -j 4
  PROFILE=release
else
  cargo build --locked --manifest-path native/Cargo.toml --target "${TARGET}" --lib --features native-jolt -j 4
  PROFILE=debug
fi

TARGET_DIR=$(resolve_cargo_target_dir)
STATICLIB="${TARGET_DIR}/${TARGET}/${PROFILE}/libair_native.a"
if [ ! -f "${STATICLIB}" ]; then
  echo "build-rust.sh: expected staticlib missing: ${STATICLIB}" >&2
  exit 1
fi
cp "${STATICLIB}" "${OUT}/lib/libair_native.a"
node native/tools/export-rocket-mission.mjs "${OUT}/rocket-mission.json"
node platform/ios/stage-assets.mjs "${OUT}"