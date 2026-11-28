#!/usr/bin/env bash
# Start the Periscope network relay with rootless Podman: c2w-net (egress-limited) and Caddy (TLS
# and the token check) on a private Podman network. Run as a normal user from the repository root:
#   relay/run.sh            build if needed, start, print the address to paste into Periscope
#   relay/run.sh stop       stop and remove both containers
# Settings live in relay/.env (created on the first run, ignored by git):
#   RELAY_DOMAIN  the name Caddy serves and gets a certificate for, e.g. relay.example.org
#   RELAY_TOKEN   the secret every client must send
#   RELAY_DNS     optional: DNS servers for the guest, e.g. 1.1.1.1,9.9.9.9 (default: this machine's)
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
env_file="relay/.env"
net="periscope-relay"
caddy_image="docker.io/library/caddy:2.11.8-alpine@sha256:f6228111e5fafa1a5238258d0858e103f10599b8d1659a146e7726681a002bb9"
https_port="${RELAY_HTTPS_PORT:-443}"
http_port="${RELAY_HTTP_PORT:-80}"

if [ "${1:-}" = "stop" ]; then
  podman rm -f relay-caddy relay-c2w-net >/dev/null 2>&1 || true
  echo "relay stopped"
  exit 0
fi

if [ ! -f "$env_file" ]; then
  read -r -p "Domain name for the relay (DNS must point at this machine): " domain
  token="$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n')"
  umask 077
  printf 'RELAY_DOMAIN=%s\nRELAY_TOKEN=%s\n' "$domain" "$token" > "$env_file"
  echo "wrote $env_file"
fi
# shellcheck disable=SC1090
. "$env_file"
: "${RELAY_DOMAIN:?set RELAY_DOMAIN in $env_file}"
: "${RELAY_TOKEN:?set RELAY_TOKEN in $env_file}"

# Some networks rewrite DNS answers for sites they block. RELAY_DNS lets the guest use other servers.
dns_args=()
for s in ${RELAY_DNS//,/ }; do
  [[ "$s" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || { echo "RELAY_DNS: '$s' is not an IPv4 address" >&2; exit 1; }
  dns_args+=(--dns "$s")
done

if [ ! -e c2w/cmd/c2w-net/main.go ]; then
  git submodule update --init c2w
fi
podman build -q -t localhost/periscope-relay --build-context c2w=c2w -f relay/Containerfile relay >/dev/null

podman network exists "$net" || podman network create "$net" >/dev/null
podman rm -f relay-caddy relay-c2w-net >/dev/null 2>&1 || true

podman run -d --name relay-c2w-net --network "$net" --restart unless-stopped \
  --cap-drop all --cap-add NET_ADMIN --cap-add SETUID --cap-add SETGID \
  --read-only --tmpfs /tmp ${dns_args[@]+"${dns_args[@]}"} \
  localhost/periscope-relay >/dev/null

podman run -d --name relay-caddy --network "$net" --restart unless-stopped \
  -p "${http_port}:80" -p "${https_port}:443" \
  -e RELAY_DOMAIN="$RELAY_DOMAIN" -e RELAY_TOKEN="$RELAY_TOKEN" \
  -v "$root/relay/Caddyfile:/etc/caddy/Caddyfile:ro,Z" \
  -v periscope-relay-caddy-data:/data -v periscope-relay-caddy-config:/config \
  "$caddy_image" >/dev/null

port_suffix=""
[ "$https_port" = 443 ] || port_suffix=":$https_port"
echo "relay running. Paste this into Periscope, Settings > Network:"
echo "  wss://${RELAY_DOMAIN}${port_suffix}/?token=${RELAY_TOKEN}"
