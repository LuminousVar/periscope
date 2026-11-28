#!/usr/bin/env bash
# Check a kernel .config against kernel/required.config. Exits 1 if anything is missing.
#   verify-config.sh --config /boot/config-X --required required.config [--cmdline "lsm=..."] [--quiet]
# Prints one line per option: "ok   CONFIG_X=y" or "MISS CONFIG_X (want y, have m)".
set -euo pipefail

config="" required="" cmdline="" quiet=0
while [ $# -gt 0 ]; do
  case "$1" in
    --config) config="$2"; shift 2 ;;
    --required) required="$2"; shift 2 ;;
    --cmdline) cmdline="$2"; shift 2 ;;
    --quiet) quiet=1; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
[ -r "$config" ] || { echo "cannot read config: $config" >&2; exit 2; }
[ -r "$required" ] || { echo "cannot read required list: $required" >&2; exit 2; }

have() {
  # value of CONFIG_X in the config: y, m, a quoted string, or "unset"
  local v
  v="$(grep -E "^$1=" "$config" | tail -1 | cut -d= -f2- || true)"
  echo "${v:-unset}"
}

miss=0 total=0
while IFS= read -r line || [ -n "$line" ]; do
  line="${line%%#*}"
  line="$(echo "$line" | xargs)"
  [ -z "$line" ] && continue
  total=$((total + 1))
  if [[ "$line" == @lsm\ * ]]; then
    want="${line#@lsm }"
    lsm_cfg="$(have CONFIG_LSM | tr -d '"')"
    lsm_cmd="$(echo "$cmdline" | tr ' ' '\n' | sed -n 's/^lsm=//p' | tail -1)"
    if echo ",$lsm_cfg," | grep -q ",$want,"; then
      [ "$quiet" = 1 ] || echo "ok   LSM $want (CONFIG_LSM)"
    elif echo ",$lsm_cmd," | grep -q ",$want,"; then
      [ "$quiet" = 1 ] || echo "ok   LSM $want (lsm= on the kernel command line; CONFIG_LSM=\"$lsm_cfg\")"
    else
      echo "MISS LSM $want (CONFIG_LSM=\"$lsm_cfg\", cmdline lsm=\"$lsm_cmd\")"
      miss=$((miss + 1))
    fi
    continue
  fi
  name="${line%%=*}"
  want="${line#*=}"
  got="$(have "$name")"
  if echo "|$want|" | grep -q "|$got|"; then
    [ "$quiet" = 1 ] || echo "ok   $name=$got"
  else
    echo "MISS $name (want $want, have $got)"
    miss=$((miss + 1))
  fi
done < "$required"

echo "kernel config: $((total - miss))/$total required options present"
[ "$miss" -eq 0 ]
