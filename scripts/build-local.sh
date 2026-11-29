#!/usr/bin/env bash
# Local build of the browser VM, same stages and build args as .github/workflows/build.yml.
# Works with Docker (buildx) or rootless Podman. Run as a normal user from the repo root:
#   scripts/build-local.sh            build everything into out/c2w and dist/
#   BUILDER=podman scripts/build-local.sh
# Then serve it:  bun run web/serve.ts   (http://127.0.0.1:8080/)
#
# CI goes through the c2w CLI built from the patched submodule. This script calls the builder
# directly with the arguments c2w would pass, so it needs no Go toolchain and also works on
# Podman (whose buildx shim does not implement --output type=local).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

BUILDER="${BUILDER:-}"
if [ -z "$BUILDER" ]; then
  if command -v docker >/dev/null && docker buildx version 2>/dev/null | grep -qi 'github.com/docker/buildx'; then
    BUILDER=docker
  elif command -v podman >/dev/null; then
    BUILDER=podman
  else
    echo "need docker (with buildx) or podman" >&2
    exit 1
  fi
fi

VM_MEMORY_SIZE_MB="${VM_MEMORY_SIZE_MB:-1024}"
VM_CORE_NUMS="${VM_CORE_NUMS:-1}"
ROOTFS_FREE_MB="${ROOTFS_FREE_MB:-1024}"
TB_SIZE="${TB_SIZE:-256}"
LINUX_LOGLEVEL="${LINUX_LOGLEVEL:-0}"
GUEST_IMAGE="${GUEST_IMAGE:-localhost/periscope-guest:local}"

echo "== builder: $BUILDER"
scripts/apply-patches.sh

echo "== guest image"
"$BUILDER" build -f guest/Dockerfile -t "$GUEST_IMAGE" .

echo "== export guest image for c2w"
work="$root/out/work"
rm -rf "$work/img" && mkdir -p "$work/img"
if [ "$BUILDER" = podman ]; then
  podman save --format docker-archive "$GUEST_IMAGE" | tar -x -C "$work/img"
else
  docker save "$GUEST_IMAGE" | tar -x -C "$work/img"
fi

build_args=(
  -f c2w/Dockerfile --build-context "assets=$root/c2w" --target js --platform linux/amd64
  --build-arg TARGETARCH=amd64 --build-arg TARGETPLATFORM=linux/amd64
  --build-arg GUEST_MODE=host --build-arg LOAD_MODE=raw
  --build-arg VM_MEMORY_SIZE_MB="$VM_MEMORY_SIZE_MB" --build-arg VM_CORE_NUMS="$VM_CORE_NUMS"
  --build-arg ROOTFS_FREE_MB="$ROOTFS_FREE_MB" --build-arg TB_SIZE="$TB_SIZE"
  --build-arg LINUX_LOGLEVEL="$LINUX_LOGLEVEL" --build-arg INIT_DEBUG=false
)

echo "== c2w conversion (QEMU-Wasm, GUEST_MODE=host); the first run takes a long time"
rm -rf "$root/out/c2w" && mkdir -p "$root/out/c2w"
if [ "$BUILDER" = podman ]; then
  podman build "${build_args[@]}" -t localhost/periscope-c2w-js:local "$work/img"
  cid="$(podman create localhost/periscope-c2w-js:local /none)"
  trap 'podman rm -f "$cid" >/dev/null 2>&1 || true' EXIT
  podman export "$cid" | tar -x -C "$root/out/c2w"
else
  docker buildx build --progress=plain "${build_args[@]}" --output "type=local,dest=$root/out/c2w" "$work/img"
fi
ls -la "$root/out/c2w" "$root/out/c2w/pack"

echo "== dist/"
(cd web && bun install --frozen-lockfile)
bun run web/build.ts --vm out/c2w --out dist
echo "done. Serve with: bun run web/serve.ts"
