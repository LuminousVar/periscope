#!/usr/bin/env bash
# Apply patches/*.patch, in order, to the c2w/ submodule working tree. The tree is reset to the
# pinned commit first, so running this again gives the same result; c2w/ never carries other edits.
# A patch that doesn't apply fails the run. The submodule commit itself stays pinned (VERSIONS.md).
#   scripts/apply-patches.sh          (--reset is accepted and means the same)
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
c2w="$root/c2w"
expected_commit="087c313479d51cdf255e4f28ded6ae7d8141297b"

if [ ! -e "$c2w/.git" ]; then
  echo "c2w/ is not checked out. Run: git submodule update --init" >&2
  exit 1
fi

actual_commit="$(git -C "$c2w" rev-parse HEAD)"
if [ "$actual_commit" != "$expected_commit" ]; then
  echo "c2w/ is at $actual_commit, expected $expected_commit (see VERSIONS.md)" >&2
  exit 1
fi

git -C "$c2w" checkout -q -- .
git -C "$c2w" clean -fdq

shopt -s nullglob
patches=("$root"/patches/*.patch)
if [ "${#patches[@]}" -eq 0 ]; then
  echo "no patches in $root/patches" >&2
  exit 1
fi

for p in "${patches[@]}"; do
  name="$(basename "$p")"
  if git -C "$c2w" apply --whitespace=nowarn --check "$p"; then
    git -C "$c2w" apply --whitespace=nowarn "$p"
    echo "applied: $name"
  else
    echo "does not apply: $name" >&2
    exit 1
  fi
done

# QEMU patches go into the c2w build context; the patched c2w Dockerfile applies them after it
# clones QEMU. qemu-patches/ is untracked in the submodule and recreated on every run.
qemu_patches=("$root"/patches/qemu/*.patch)
rm -rf "$c2w/qemu-patches"
mkdir -p "$c2w/qemu-patches"
if [ "${#qemu_patches[@]}" -gt 0 ]; then
  cp "${qemu_patches[@]}" "$c2w/qemu-patches/"
  echo "copied ${#qemu_patches[@]} QEMU patch(es) to c2w/qemu-patches/"
fi

# The browser build relies on these; fail early if a patch drifted.
grep -q '^ARG GUEST_MODE=' "$c2w/Dockerfile"
grep -q 'AS js-qemu-amd64-raw' "$c2w/Dockerfile"
grep -q 'qemu-patches' "$c2w/Dockerfile"
grep -q 'virtio-tablet-pci' "$c2w/config/qemu/args-x86_64-host.json.template"
grep -q 'lsm=[^ "]*bpf' "$c2w/config/qemu/args-x86_64-host.json.template"

# The guest image verifies its kernel against the lsm= the VM boots with; keep the two equal.
tmpl_lsm="$(grep -o 'lsm=[^ "]*' "$c2w/config/qemu/args-x86_64-host.json.template")"
guest_lsm="$(sed -n 's/^ARG KERNEL_CMDLINE_LSM=//p' "$root/guest/Dockerfile")"
if [ "$tmpl_lsm" != "$guest_lsm" ]; then
  echo "lsm mismatch: QEMU template has '$tmpl_lsm', guest/Dockerfile has '$guest_lsm'" >&2
  exit 1
fi
echo "c2w patched OK"
