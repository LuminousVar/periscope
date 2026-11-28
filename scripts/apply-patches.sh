#!/usr/bin/env bash
# Apply patches/*.patch to the c2w/ submodule working tree.
# Idempotent: a patch that is already applied is skipped, a patch that conflicts fails the run.
# The submodule commit itself stays pinned (VERSIONS.md); only its working tree changes.
#   scripts/apply-patches.sh          apply
#   scripts/apply-patches.sh --reset  drop local changes in c2w/ first, then apply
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

if [ "${1:-}" = "--reset" ]; then
  git -C "$c2w" checkout -q -- .
  git -C "$c2w" clean -fdq
fi

shopt -s nullglob
patches=("$root"/patches/*.patch)
if [ "${#patches[@]}" -eq 0 ]; then
  echo "no patches in $root/patches" >&2
  exit 1
fi

for p in "${patches[@]}"; do
  name="$(basename "$p")"
  if git -C "$c2w" apply --whitespace=nowarn --check --reverse "$p" 2>/dev/null; then
    echo "already applied: $name"
  elif git -C "$c2w" apply --whitespace=nowarn --check "$p"; then
    git -C "$c2w" apply --whitespace=nowarn "$p"
    echo "applied: $name"
  else
    echo "does not apply: $name" >&2
    exit 1
  fi
done

# The browser build relies on these; fail early if a patch drifted.
grep -q '^ARG GUEST_MODE=' "$c2w/Dockerfile"
grep -q 'AS js-qemu-amd64-raw' "$c2w/Dockerfile"
grep -q 'lsm=[^ "]*bpf' "$c2w/config/qemu/args-x86_64-host.json.template"

# The guest image verifies its kernel against the lsm= the VM boots with; keep the two equal.
tmpl_lsm="$(grep -o 'lsm=[^ "]*' "$c2w/config/qemu/args-x86_64-host.json.template")"
guest_lsm="$(sed -n 's/^ARG KERNEL_CMDLINE_LSM=//p' "$root/guest/Dockerfile")"
if [ "$tmpl_lsm" != "$guest_lsm" ]; then
  echo "lsm mismatch: QEMU template has '$tmpl_lsm', guest/Dockerfile has '$guest_lsm'" >&2
  exit 1
fi
echo "c2w patched OK"
