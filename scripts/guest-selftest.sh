#!/usr/bin/env bash
# guest-selftest: kernel checks, run inside the guest as root (installed as
# /usr/local/bin/guest-selftest). One line per item:
#   PASS <item> (<seconds>s): <detail>
#   FAIL <item> (<seconds>s): <detail>
# and a last line the CI smoke test waits for:
#   SELFTEST DONE pass=<n> fail=<n> seconds=<n>
# Full outputs (bpftool probe, bpftrace) are kept in /run/periscope/selftest/.
set -u

out=/run/periscope/selftest
mkdir -p "$out"
share=/usr/local/share/periscope
objs=/usr/local/lib/periscope/bpf
bpftrace_timeout="${SELFTEST_BPFTRACE_TIMEOUT:-900}"
pass=0 fail=0 start_all=$SECONDS

report() { # report PASS|FAIL item started_at detail
  local status="$1" item="$2" t0="$3" detail="$4"
  printf '%s %s (%ss): %s\n' "$status" "$item" "$((SECONDS - t0))" "$detail"
  if [ "$status" = PASS ]; then pass=$((pass + 1)); else fail=$((fail + 1)); fi
}

if [ "$(id -u)" -ne 0 ]; then
  echo "guest-selftest must run as root" >&2
  exit 2
fi

echo "== guest-selftest $(date -u +%FT%TZ)"

# 1. kernel and machine
t0=$SECONDS
if [ "$(uname -m)" = x86_64 ]; then
  report PASS uname "$t0" "$(uname -a)"
else
  report FAIL uname "$t0" "unexpected machine $(uname -m): $(uname -a)"
fi

t0=$SECONDS
flags="$(grep -m1 '^flags' /proc/cpuinfo)"
have_flags=""
for f in sse4_2 popcnt avx avx2 aes; do
  if echo "$flags" | grep -qw "$f"; then have_flags="$have_flags $f"; fi
done
if echo "$flags" | grep -qw sse4_2 && echo "$flags" | grep -qw popcnt; then
  report PASS cpu-x86-64-v2 "$t0" "$(nproc) vCPU, model '$(grep -m1 '^model name' /proc/cpuinfo | cut -d: -f2 | xargs)', has:${have_flags}"
else
  report FAIL cpu-x86-64-v2 "$t0" "missing sse4_2/popcnt, has:${have_flags}"
fi

# 2. kernel config (same list the image build enforces) and runtime state
t0=$SECONDS
cfg="/boot/config-$(uname -r)"
if res="$("$share/kernel/verify-config.sh" --config "$cfg" --required "$share/kernel/required.config" --cmdline "$(cat /proc/cmdline)" --quiet 2>&1)"; then
  report PASS kernel-config "$t0" "$(echo "$res" | tail -1)"
else
  report FAIL kernel-config "$t0" "$(echo "$res" | tr '\n' ';')"
fi

t0=$SECONDS
if [ -s /sys/kernel/btf/vmlinux ]; then
  report PASS btf "$t0" "/sys/kernel/btf/vmlinux $(stat -c %s /sys/kernel/btf/vmlinux) bytes"
else
  report FAIL btf "$t0" "/sys/kernel/btf/vmlinux missing"
fi

t0=$SECONDS
lsms="$(cat /sys/kernel/security/lsm 2>/dev/null || echo unreadable)"
if echo ",$lsms," | grep -q ',bpf,'; then
  report PASS lsm-bpf "$t0" "active LSMs: $lsms"
else
  report FAIL lsm-bpf "$t0" "bpf not active, LSMs: $lsms"
fi

t0=$SECONDS
mountpoint -q /sys/fs/bpf || mount -t bpf bpf /sys/fs/bpf 2>/dev/null
mountpoint -q /sys/kernel/tracing || mount -t tracefs tracefs /sys/kernel/tracing 2>/dev/null
if mountpoint -q /sys/fs/bpf && mountpoint -q /sys/kernel/tracing; then
  report PASS bpffs-tracefs "$t0" "/sys/fs/bpf and /sys/kernel/tracing mounted"
else
  report FAIL bpffs-tracefs "$t0" "bpffs or tracefs not mounted"
fi

t0=$SECONDS
jit="$(cat /proc/sys/net/core/bpf_jit_enable 2>/dev/null || echo missing)"
if [ "$jit" = 1 ] || [ "$jit" = 2 ]; then
  report PASS bpf-jit "$t0" "bpf_jit_enable=$jit"
else
  report FAIL bpf-jit "$t0" "bpf_jit_enable=$jit"
fi

# 3. bpftool feature probe
t0=$SECONDS
if bpftool feature probe kernel > "$out/bpftool-probe.txt" 2>&1; then
  progs="$(grep -c 'program_type .* is available' "$out/bpftool-probe.txt")"
  noprogs="$(grep -c 'program_type .* is NOT available' "$out/bpftool-probe.txt")"
  report PASS bpftool-probe "$t0" "$progs program types available, $noprogs not; full output $out/bpftool-probe.txt"
else
  report FAIL bpftool-probe "$t0" "$(tail -3 "$out/bpftool-probe.txt" | tr '\n' ';')"
fi

# 4. hook matrix: load and attach one tiny program per hook type
for hook in tracepoint kprobe fentry lsm; do
  t0=$SECONDS
  pin="/sys/fs/bpf/periscope-$hook"
  rm -rf "$pin"
  if bpftool prog loadall "$objs/$hook.bpf.o" "$pin" autoattach > "$out/hook-$hook.txt" 2>&1; then
    report PASS "hook-$hook" "$t0" "loaded and attached ($objs/$hook.bpf.o)"
  else
    report FAIL "hook-$hook" "$t0" "$(grep -v '^$' "$out/hook-$hook.txt" | tail -2 | tr '\n' ';')"
  fi
  rm -rf "$pin"
done

# 5. the bpftrace one-liner on the execve tracepoint
t0=$SECONDS
rm -f "$out/bpftrace.txt"
bpftrace -e 'tracepoint:syscalls:sys_enter_execve { printf("EXECVE %s\n", str(args->filename)); exit(); }' \
  > "$out/bpftrace.txt" 2>&1 &
bt=$!
# exec something until bpftrace has attached and seen it
while kill -0 "$bt" 2>/dev/null && [ $((SECONDS - t0)) -lt "$bpftrace_timeout" ]; do
  /bin/true
  sleep 2
done
if kill -0 "$bt" 2>/dev/null; then
  kill "$bt" 2>/dev/null
  wait "$bt" 2>/dev/null
  report FAIL bpftrace-execve "$t0" "no event within ${bpftrace_timeout}s; $(tail -2 "$out/bpftrace.txt" | tr '\n' ';')"
else
  wait "$bt"
  if grep -q '^EXECVE /' "$out/bpftrace.txt"; then
    report PASS bpftrace-execve "$t0" "$(grep -m1 '^EXECVE' "$out/bpftrace.txt")"
  else
    report FAIL bpftrace-execve "$t0" "$(tail -3 "$out/bpftrace.txt" | tr '\n' ';')"
  fi
fi

echo "SELFTEST DONE pass=$pass fail=$fail seconds=$((SECONDS - start_all))"
[ "$fail" -eq 0 ]
