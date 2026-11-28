#!/bin/sh
# Relay entrypoint. c2w-net turns the browser guest's Ethernet frames into ordinary connections
# made from this container, so this container's network is what the guest can reach. Before
# starting it, allow the public internet and DNS, and refuse everything a guest should not touch:
# private and link-local ranges (other hosts on the relay's network, the cloud metadata service at
# 169.254.169.254) and this container's own loopback (c2w-net maps 192.168.127.254 to 127.0.0.1).
# Then run c2w-net as nobody. Needs --cap-add NET_ADMIN (namespaced; rootless Podman is fine).
set -eu

resolvers="$(awk '$1 == "nameserver" && $2 ~ /^[0-9.]+$/ {print $2}' /etc/resolv.conf | paste -sd, -)"
if [ -z "$resolvers" ]; then
  echo "relay: no IPv4 nameserver in /etc/resolv.conf" >&2
  exit 1
fi

nft -f - <<EOF
table inet relay {
  set blocked4 {
    type ipv4_addr; flags interval
    elements = { 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12,
                 192.0.0.0/24, 192.168.0.0/16, 198.18.0.0/15, 224.0.0.0/4, 240.0.0.0/4 }
  }
  set blocked6 {
    type ipv6_addr; flags interval
    elements = { ::1/128, fc00::/7, fe80::/10, ff00::/8 }
  }
  chain output {
    type filter hook output priority 0; policy accept;
    ct state established,related accept
    # Rootless Podman's port forwarder (pasta) reaches this port over the container's loopback, as
    # root. c2w-net, which makes the guest's connections, runs as nobody and stays blocked.
    oifname "lo" meta skuid 0 tcp dport 8888 accept
    ip daddr { $resolvers } meta l4proto { tcp, udp } th dport 53 accept
    ip daddr @blocked4 counter reject
    ip6 daddr @blocked6 counter reject
  }
}
EOF
echo "relay: egress limited to public addresses (DNS via $resolvers)"

exec su-exec nobody:nobody /usr/local/bin/c2w-net --listen-ws 0.0.0.0:8888 "$@"
