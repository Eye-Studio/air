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
export BINDGEN_EXTRA_CLANG_ARGS="--target=${CLANG_TARGET} -isysroot ${SDKROOT}"
OUT="${PROJECT_DIR}/build/${PLATFORM_NAME}"
mkdir -p "${OUT}/lib"
cd "${ROOT}"
if [ "${CONFIGURATION}" = Release ]; then
    cargo build --release --locked --manifest-path native/Cargo.toml --target "${TARGET}" --lib --features native-jolt -j 4
    PROFILE=release
else
    cargo build --locked --manifest-path native/Cargo.toml --target "${TARGET}" --lib --features native-jolt -j 4
    PROFILE=debug
fi
cp "${ROOT}/native/target/${TARGET}/${PROFILE}/libair_native.a" "${OUT}/lib/libair_native.a"
node native/tools/export-rocket-mission.mjs "${OUT}/rocket-mission.json"
node platform/ios/stage-assets.mjs "${OUT}"
