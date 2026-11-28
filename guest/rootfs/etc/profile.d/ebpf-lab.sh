# Login banner for the browser console (once per login shell).
if [ -t 1 ] && [ -z "${EBPF_LAB_BANNER_SHOWN:-}" ] && [ -r /etc/ebpf-lab/banner ]; then
  export EBPF_LAB_BANNER_SHOWN=1
  cat /etc/ebpf-lab/banner
fi
