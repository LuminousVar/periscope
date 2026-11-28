# Agent requirements

Research date: 2026-11-28. Rule: **vendor sources only**. Third-party summaries (MSP help centers,
reseller KBs) turned up in searches and were **left out**, even where they looked plausible.

## Bottom line

| Vendor | Public vendor material that exists | What is behind a login |
|---|---|---|
| CrowdStrike Falcon (Linux) | Distro and sensor-version matrix (public FAQ). Install flow, falconctl flags, regions, and the eBPF-default/kernel-fallback rule (official GitHub repos) | Kernel support list, eBPF/user-mode kernel requirements, hardware sizing, sensor network endpoints, TLS interception policy, RFM details |
| SentinelOne Linux agent | One 2020 datasheet (outdated distro list, "no kernel modules required") | Effectively everything current: distro/kernel matrix, eBPF requirements, install CLI, network requirements, sizing, decommission settings |

So the **kernel config list below is our own lab baseline**, not a vendor-stated requirement. No
public vendor document lists required kernel `CONFIG_*` options for either agent.

## 1. CrowdStrike Falcon sensor for Linux

### 1.1 Sources

| ID | Source | Version read |
|---|---|---|
| CS-FAQ | https://www.crowdstrike.com/en-us/products/faq/ (section "What Linux versions does the Falcon agent support?") | fetched 2026-11-28, no last-updated date on the page |
| CS-SCRIPTS | https://github.com/CrowdStrike/falcon-scripts `bash/install/falcon-linux-install.sh` and `README.md` | `a728cc92a33274b14abf2b03a095a8f1841b691c` (2026-11-13) |
| CS-HELM | https://github.com/CrowdStrike/falcon-helm `helm-charts/falcon-sensor/` | `cf5ebe1b259159bd04484533038fc6ed8758fec2` (2026-11-02) |
| CS-OPERATOR | https://github.com/CrowdStrike/falcon-operator `docs/resources/node/README.md` | `e22d665df583858f83409a3af830cb28b34884fa` (2026-11-25) |
| CS-DEV | https://developer.crowdstrike.com/falcon-sensor/ (Bash install, Ansible `falconctl`, `kernel_support_info`) | fetched 2026-11-28 |

### 1.2 Supported distributions (x86_64), from CS-FAQ

| Distro | Minimum sensor |
|---|---|
| Ubuntu 24.04 | 7.19.17219 |
| Ubuntu 22.04, 20.04, 18.04, 16.04 | all supported sensor versions |
| RHEL / Alma / Rocky 10.2, 9.8 | 7.38.19102 |
| RHEL / Alma / Rocky 8.10 | 7.16.16903 |
| RHEL 7.9 | all supported sensor versions |
| SLES 16.0 / 15.7 SP7 / 12.5 SP5 | 7.40.19311 / 7.29.18202 / all |
| Oracle Linux 10 UEK8 / 9 UEK8 / 8 UEK7 / 7 UEK6 | 7.27.18003 / 7.25.17804 / all / 7.15.16803 |

The FAQ gives **no kernel versions**. It defers to "the product documentation for the list of
operating systems and their respective supported kernel versions".

### 1.3 Backend (kernel mode vs eBPF/user mode)

- "The sensor uses eBPF by default, but falls back to kernel mode on unsupported kernel versions."
  (CS-HELM `values.yaml:9-10`, also in the CS-OPERATOR CRD.)
- `--backend` (`auto|bpf|kernel`) exists on sensors > 6.46.0 (CS-DEV falconctl). For sensor
  **>= 7.40** the Helm chart and operator mark the backend option **deprecated and ignored**
  (CS-HELM README support table, CS-OPERATOR node README). CS-SCRIPTS still accepts
  `FALCON_BACKEND=auto|bpf|kernel`.
- Mode check (CS-OPERATOR node README): a process named `falcon-sensor` means kernel mode,
  `falcon-sensor-bpf` means eBPF mode.
- **Lab impact:** on a custom kernel with no loadable modules, a fallback to kernel mode cannot
  work. If the sensor decides our kernel is "unsupported" for eBPF, the expected result is a failed
  or reduced-functionality sensor. We will record that and stop, as required.

### 1.4 Privileges the vendor publishes for user mode

From CS-HELM `templates/daemonset.yaml` (node sensor): `privileged: true`, `runAsUser: 0`,
`hostPID: true`, `hostNetwork: true`, and host paths `/opt/CrowdStrike/falconstore` and
`/opt/CrowdStrike/config`. For GKE Autopilot (unprivileged with an explicit capability list), the
chart adds: `SYS_ADMIN SETGID SETUID SYS_PTRACE SYS_CHROOT DAC_OVERRIDE SETPCAP DAC_READ_SEARCH BPF
PERFMON SYS_RESOURCE NET_RAW CHOWN NET_ADMIN`.

That is the only vendor-published "what the eBPF sensor needs" list. It is capabilities, not kernel
config. It confirms the c2w default container (containerd default capabilities, separate PID
namespace) is **not** enough. The guest must run the sensor as root in the initial namespaces.

### 1.5 Install and configure flow (from CS-SCRIPTS)

| Step | Vendor command |
|---|---|
| Install (Ubuntu) | `DEBIAN_FRONTEND=noninteractive apt-get -qq install -y "$pkg"` (script lines 609-621) |
| Install (RPM distros) | `dnf/yum/zypper install -y "$pkg"`, falling back to `rpm -ivh --nodeps "$pkg"` (lines 593-599) |
| Configure | `/opt/CrowdStrike/falconctl -s -f --cid=<CID> [--provisioning-token=<T>] [--tags=..] [--apd=..] [--aph=..] [--app=..] [--backend=..] [--cloud=..] [--billing=..]` (lines 286-339) |
| Start | `systemctl restart falcon-sensor` (lines 350-353) |
| Check | `/opt/CrowdStrike/falconctl -g --version`, `/opt/CrowdStrike/falconctl -g --aid`. The README says `aid=none` right after install is normal because registration is asynchronous |
| Proxy | `--aph=<host> --app=<port> --apd=<true/false>`. The Ansible doc's wording on `apd` polarity is confusing, so confirm in the portal |
| Cloud | `--cloud=us-1/us-2/us-3/eu-1/us-gov-1/us-gov-2` (sensor 7.28.0+ unified installer) |
| Uninstall | needs `FALCON_MAINTENANCE_TOKEN` when uninstall protection is on (7.20+). `FALCON_REMOVE_HOST=true` hides the host via API. The README recommends **Host Retention Policies** over manual removal |

We will **not** use the vendor install script itself: it wants API credentials to fetch the
package and token. `scripts/install-agent.sh` (Phase 3) will run the same documented `apt-get` and
`falconctl` steps on a locally provided package.

### 1.6 Network

| Item | Status |
|---|---|
| Installer/API hosts (used only by the API-based script) | `api.crowdstrike.com` (us-1), `api.us-2.crowdstrike.com`, `api.us-3.crowdstrike.com`, `api.eu-1.crowdstrike.com`, `api.laggar.gcw.crowdstrike.com` (us-gov-1), `api.us-gov-2.crowdstrike.mil` (CS-SCRIPTS lines 783-788). **Not needed** if the package and CID are supplied locally |
| Sensor-to-cloud endpoints (the hostnames the running sensor connects to) | **not public**, pull from portal |
| Ports | **not public**, pull from portal |
| TLS interception / SSL inspection support | **not public**, pull from portal. Design assumption until then: **not supported**, so traffic must be passed through raw |

### 1.7 Not public (CrowdStrike)

Kernel support list per distro; minimum kernel and required features for the eBPF backend (BTF,
BPF LSM, kprobes, fentry, tracepoints, ring buffer); CPU instruction-set baseline; RAM, CPU, and
disk sizing; RFM triggers and how to read them (`falconctl -g --rfm-state` is widely referenced but
not in the sources above); sensor endpoints, ports, and proxy/TLS policy; whether Linux hosts can be
marked ephemeral.

## 2. SentinelOne Linux agent

### 2.1 Sources

| ID | Source | Result |
|---|---|---|
| S1-DS2020 | https://go.sentinelone.com/rs/327-MNM-087/images/Linux.pdf, document code `S1-GSS-LINUX-12042020` | read (text extracted locally) |
| S1-WEB | sentinelone.com blog posts on Linux agent v22.3 and eBPF for CWPP, and the Singularity Core page | **HTTP 429** (rate limited), not read |
| S1-PORTAL | SentinelOne Support Portal and Knowledge Base | login required |

### 2.2 What the 2020 datasheet says

- "Stability. No kernel modules required." and "Operational stability. No kernel modules."
- Distros (2020): Ubuntu 14.04, 16.04, 18.04, 19.04, 19.10, 20.04; RHEL 6.4+, 7.1-7.9, 8.0-8.3;
  CentOS 6.4+, 7.1-7.8, 8.0-8.2; Oracle 6.9, 6.10, 7.7, 8.0-8.2; Amazon AMI 2, 2017.03, 2018.03;
  SLES 12.x, 15.x; Fedora 25-30, 31 (kernel 5.5.x+), 32; Debian 8, 9, 10; Virtuozzo 7;
  Scientific Linux 6, 7.
- It is **six years old** and lists neither Ubuntu 22.04 nor 24.04. Do not treat it as the current
  matrix.

### 2.3 Not public (SentinelOne)

Everything needed to run this test: current distro and kernel matrix for the agent version you
hold; whether and how it uses eBPF (minimum kernel, BTF, BPF LSM, kprobes, fanotify); install
commands and how the site/management token is passed; sizing; management console endpoints and
ports; proxy and TLS-inspection support; decommission and auto-decommission settings for offline
agents.

## 3. What to pull from the vendor portals

Pull these and drop the text (not the installers) into `docs/vendor-notes/` as plain notes. That
folder will be committed, so **redact tenant hostnames, CIDs, and tokens first**.

### CrowdStrike (Falcon console > Support and resources > Documentation)

1. *Falcon sensor for Linux deployment guide*, the **system requirements** section: CPU, RAM, disk,
   supported architectures, and any instruction-set baseline (SSE4.2, AVX).
2. The **supported kernels** page for Ubuntu 22.04 and 24.04, plus the rule for "unsupported
   kernel", which decides eBPF vs kernel-mode fallback vs RFM.
3. The **user mode / eBPF** section: minimum kernel version, whether BTF (`/sys/kernel/btf/vmlinux`)
   is mandatory, and any required kernel features or config.
4. **Network/firewall requirements** for your cloud (us-1, us-2, eu-1, ...): sensor hostnames,
   ports, proxy support, and an explicit statement on TLS/SSL inspection.
5. **RFM (reduced functionality mode)**: causes and the exact `falconctl` command to read it.
6. **Host retention / inactive host cleanup / hide host**, and whether Linux supports an
   ephemeral or "cloud workload" lifecycle setting.
7. Release notes for the exact sensor version you will test (7.40 or later?), and the package
   SHA-256 shown on the Sensor Downloads page.
8. Optional: query kernel support for our kernel with the API behind the Ansible
   `kernel_support_info` module (filter `release:'<uname -r>'+architecture:'x86_64'`).

### SentinelOne (Support Portal / Knowledge Base)

1. **Linux Agent system requirements** and **supported distributions/kernels** for your agent
   version.
2. The Linux agent's **eBPF / kernel-module-free** architecture note: minimum kernel, BTF, required
   kernel features, and behaviour on an unknown or custom kernel.
3. The **Linux Agent installation guide**: exact `.deb`/`.rpm` install command and how the
   site/management token is supplied (CLI flag, environment variable, or config file), plus the
   `sentinelctl` status commands.
4. **Network requirements**: management console hostnames, ports, proxy support, TLS inspection.
5. **Offline agent decommission** and **auto-decommission** settings, and any VDI/ephemeral
   option for Linux.
6. Hardware sizing (CPU, RAM, disk).

## 4. Lab kernel baseline (ours, not vendor-stated)

Because neither vendor publishes kernel config requirements, the guest kernel must at least match
what a stock distro kernel provides for eBPF-based agents. This list is the prompt's list plus our
additions. It is the input to `kernel/` if we keep the custom kernel. If we boot the stock Ubuntu
kernel, every item is already present except `bpf` in `CONFIG_LSM`, which we enable with the
`lsm=` boot parameter (see [ARCHITECTURE.md](ARCHITECTURE.md) section 4).

| Group | Options | Why |
|---|---|---|
| Prompt list | `BPF BPF_SYSCALL BPF_JIT HAVE_EBPF_JIT DEBUG_INFO DEBUG_INFO_BTF BPF_EVENTS KPROBES KPROBE_EVENTS UPROBE_EVENTS FTRACE FUNCTION_TRACER DYNAMIC_FTRACE FTRACE_SYSCALLS TRACEPOINTS BPF_LSM LSM(+bpf) FANOTIFY AUDIT AUDITSYSCALL SECURITYFS CGROUP_BPF NET_CLS_BPF NET_SCH_INGRESS` | user requirement. `HAVE_EBPF_JIT` is arch-selected, so we verify it but cannot set it |
| LSM plumbing | `SECURITY SECURITY_NETWORK` | `BPF_LSM` depends on `SECURITY`. Socket LSM hooks need `SECURITY_NETWORK` |
| fentry/fexit, multi-kprobe | `DYNAMIC_FTRACE_WITH_DIRECT_CALLS FPROBE FUNCTION_GRAPH_TRACER` | BPF trampolines on x86 and `kprobe_multi` |
| Symbols and headers | `KALLSYMS KALLSYMS_ALL DEBUG_FS IKHEADERS` | kprobe symbol lookup, tracefs under debugfs, header fallback for BCC-style tools |
| On-access blocking | `FANOTIFY_ACCESS_PERMISSIONS` | permission events used by on-access scanners |
| tc/XDP | `NET_SCHED NET_CLS_ACT NET_ACT_BPF` | `NET_CLS_BPF` and `NET_SCH_INGRESS` depend on `NET_SCHED`, and direct-action needs `NET_CLS_ACT` |
| Containment | `NETFILTER NF_TABLES NF_CONNTRACK IPV6` | both products advertise network isolation and firewall control |
| Process events | `CONNECTOR PROC_EVENTS TASKSTATS` | netlink process connector, a common EDR fallback |
| Userland | `SYSVIPC KEYS AUTOFS_FS TMPFS_XATTR DEVTMPFS_MOUNT CGROUP_PERF CPUSETS CHECKPOINT_RESTORE` | systemd and common daemons expect them. c2w's config lacks several |
| Modules | `MODULES` | some agents probe `modprobe`. Kernel-mode Falcon would need vendor modules built for this exact kernel, which will not exist either way |
