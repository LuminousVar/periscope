# syntax=docker/dockerfile:1.7
# Guest image for the browser VM (c2w GUEST_MODE=host): Ubuntu 24.04 with its stock kernel,
# systemd as PID 1, and the eBPF tooling. Build context: the repository root.
#   docker build -f guest/Dockerfile -t ebpf-lab-guest:dev .
# Versions: VERSIONS.md. Packages come from one Ubuntu archive snapshot, so a rebuild gets the
# same versions; the explicit =versions below make a drift fail loudly instead of silently.

ARG UBUNTU_IMAGE=docker.io/library/ubuntu:24.04@sha256:562111b88caa79c71391c0c4d3c2114a7d5c35915c20561fd893cb1e07929e6b
ARG APT_SNAPSHOT=20261128T000000Z
ARG KVER=6.8.0-151-generic
ARG KPKG=6.8.0-151.151
# Must match lsm= in c2w/config/qemu/args-x86_64-host.json.template (checked by apply-patches.sh).
ARG KERNEL_CMDLINE_LSM=lsm=landlock,lockdown,yama,integrity,apparmor,bpf

# ---------------------------------------------------------------------------------------------
# Build stage: small BPF objects for the hook matrix in guest-selftest (tracepoint, kprobe, fentry,
# LSM) and the c2w-session helper. Compiled here so the guest needs no compiler.
FROM ${UBUNTU_IMAGE} AS lab-build
ARG APT_SNAPSHOT
ENV DEBIAN_FRONTEND=noninteractive
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates; \
    echo "APT::Snapshot \"${APT_SNAPSHOT}\";" > /etc/apt/apt.conf.d/50snapshot; \
    apt-get update; \
    apt-get install -y --no-install-recommends clang llvm libbpf-dev linux-libc-dev libc6-dev; \
    rm -rf /var/lib/apt/lists/*
COPY guest/bpf/ /src/bpf/
COPY guest/tools/ /src/tools/
RUN set -eux; mkdir -p /out/bpf /out/bin; cd /src/bpf; \
    for f in *.bpf.c; do \
      clang -O2 -g -target bpf -D__TARGET_ARCH_x86 -I/usr/include/x86_64-linux-gnu -c "$f" -o "/out/bpf/${f%.c}.o"; \
    done; \
    clang -O2 -Wall -Werror -o /out/bin/c2w-session /src/tools/c2w-session.c; \
    ls -la /out/bpf /out/bin

# ---------------------------------------------------------------------------------------------
FROM ${UBUNTU_IMAGE}
ARG APT_SNAPSHOT
ARG KVER
ARG KPKG
ARG KERNEL_CMDLINE_LSM
ENV DEBIAN_FRONTEND=noninteractive

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates; \
    echo "APT::Snapshot \"${APT_SNAPSHOT}\";" > /etc/apt/apt.conf.d/50snapshot; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
      systemd=255.4-1ubuntu8.19 systemd-sysv systemd-resolved udev dbus kmod \
      iproute2 iputils-ping ca-certificates curl procps psmisc less \
      "linux-image-${KVER}=${KPKG}" "linux-modules-${KVER}=${KPKG}" \
      "linux-tools-${KVER}=${KPKG}" "linux-tools-common=${KPKG}" \
      bpftrace=0.20.2-1ubuntu4.3 libbpf-tools=0.29.1+ds-1ubuntu7 \
      w3m; \
    rm -f /etc/apt/apt.conf.d/50snapshot; \
    rm -rf /var/lib/apt/lists/* /var/cache/apt/*.bin; \
    test -s "/boot/config-${KVER}"; \
    test -s "/boot/vmlinuz-${KVER}"; \
    test -x "/usr/lib/linux-tools/${KVER}/bpftool"

# The lab's kernel requirements: fail the image build if the kernel lacks any of them.
COPY kernel/required.config kernel/verify-config.sh /usr/local/share/ebpf-lab/kernel/
RUN /usr/local/share/ebpf-lab/kernel/verify-config.sh \
      --config "/boot/config-${KVER}" \
      --required /usr/local/share/ebpf-lab/kernel/required.config \
      --cmdline "${KERNEL_CMDLINE_LSM}"

COPY --from=lab-build /out/bpf/ /usr/local/lib/ebpf-lab/bpf/
COPY --from=lab-build /out/bin/c2w-session /usr/local/libexec/c2w-session
COPY scripts/guest-selftest.sh /usr/local/bin/guest-selftest
COPY guest/rootfs/ /

RUN set -eux; \
    chmod 0755 /usr/local/bin/guest-selftest /usr/local/libexec/c2w-*; \
    systemctl set-default multi-user.target; \
    systemctl enable c2w-handshake.service c2w-console.service c2w-winsize.service \
      systemd-networkd.service systemd-resolved.service getty@tty1.service; \
    systemctl mask \
      serial-getty@ttyS0.service console-getty.service \
      systemd-firstboot.service systemd-networkd-wait-online.service systemd-timesyncd.service \
      apt-daily.timer apt-daily-upgrade.timer motd-news.timer dpkg-db-backup.timer \
      e2scrub_all.timer fstrim.timer; \
    systemd-machine-id-setup; \
    TERM=xterm-256color dircolors -b > /etc/ebpf-lab/ls-colors; \
    grep -q "^LS_COLORS='.*:di=" /etc/ebpf-lab/ls-colors; \
    printf 'kernel=%s\napt_snapshot=%s\n' "${KVER}" "${APT_SNAPSHOT}" > /etc/ebpf-lab/build-info
