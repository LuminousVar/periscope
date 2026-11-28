# Connecting Periscope to the internet

A web page can't open TCP connections, so the machine in your tab has no network of its own. The
relay fills that gap. The page sends the guest's network packets over a WebSocket to the relay, and
the relay makes the real connections from its own server. TLS between the guest and a website stays
end-to-end; the relay only sees which addresses the guest talks to.

The relay in `relay/` has two containers:

- `relay-c2w-net` runs `c2w-net` from the pinned container2wasm source. It hands out an address
  (`192.168.127.x`) by DHCP, answers DNS, and carries TCP and UDP. Before it starts, a firewall rule
  set limits it to public internet addresses, so a guest can't reach the server's private network or
  a cloud provider's metadata service at `169.254.169.254`.
- `relay-caddy` serves `https://your-domain` with a free Let's Encrypt certificate and only lets a
  request through when it carries `?token=` with the right secret. Everyone else gets 403.

Run one relay per person. Every tab connected to the same relay shares one virtual network.

## What you need

- A Linux server with a public IP address and Podman 4 or later. Any small VPS will do; the relay
  uses little CPU or memory.
- A DNS name that points at the server, such as `relay.example.org`.
- TCP ports 80 and 443 open to the internet. Caddy needs port 80 to get its certificate.
- `git`, to fetch this repository and its container2wasm submodule.

## Set it up

1. Let rootless Podman use ports 80 and 443. As root:

   ```bash
   echo 'net.ipv4.ip_unprivileged_port_start=80' > /etc/sysctl.d/90-periscope-relay.conf
   sysctl --system
   ```

   If the server has a firewall, open TCP 80 and 443 in it as well.

2. Let your user's containers keep running after you log out and come back after a reboot. As root,
   with your user name in place of `alice`:

   ```bash
   loginctl enable-linger alice
   ```

   Then, as that user:

   ```bash
   systemctl --user enable --now podman-restart.service
   ```

3. Fetch the repository and start the relay. As a normal user:

   ```bash
   git clone --recurse-submodules https://github.com/<you>/ebpf-wasm-sandbox.git "$HOME/periscope"
   cd "$HOME/periscope"
   relay/run.sh
   ```

   The first run asks for the domain name, creates a random token, and saves both in `relay/.env`
   (readable only by you, ignored by git). It builds the relay image, starts both containers, and
   prints the address to use:

   ```text
   relay running. Paste this into Periscope, Settings > Network:
     wss://relay.example.org/?token=k3V...
   ```

   Caddy fetches its certificate in the first minute. If the address doesn't work right away, wait a
   moment and check `podman logs relay-caddy`.

4. In Periscope, open Settings > Network, paste the address and choose Save and restart. The page
   reloads with networking on; the top bar shows the relay's host name instead of "offline".

## Check that it works

In the Terminal:

```bash
ip -4 addr show eth0
curl -sI https://example.com | head -1
w3m -dump https://lite.duckduckgo.com/lite/ | head
```

`eth0` should have a `192.168.127.x` address and `curl` should print an `HTTP/2 200` line. The guest
asks for its address as the shell starts; in our tests it had one well within 15 seconds of the
prompt. Each tab gets its own address, even on a shared relay.

Then check that the limits hold. Both of these should fail with "connection refused" or time out:

```bash
curl -m 5 http://169.254.169.254/
curl -m 5 http://192.168.1.1/
```

And from any other machine, the relay should turn away a request without the token:

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://relay.example.org/
```

That prints `403`.

## Day to day

| Task | As a normal user, in the repository folder |
|---|---|
| Stop the relay | `relay/run.sh stop` |
| Start it again | `relay/run.sh` |
| Change the token | edit `RELAY_TOKEN` in `relay/.env`, run `relay/run.sh`, paste the new address into Periscope |
| Update after `git pull` | `relay/run.sh` (it rebuilds the image) |
| Read the logs | `podman logs relay-c2w-net` and `podman logs relay-caddy` |
| Use other DNS servers | set `RELAY_DNS` in `relay/.env` (see the next section), run `relay/run.sh` |

Treat the token like a password. Anyone who has it can browse through your server, and websites will
see your server's IP address.

## When a site won't load

The guest looks up names through the relay server's DNS. Some networks answer with a different
address for sites they block, and the connection then hangs until it times out. To check, compare
what the guest gets with what a public resolver says. In the Terminal:

```bash
getent ahostsv4 lite.duckduckgo.com | head -1
```

On the relay server, as a normal user (`dig` is in the `dnsutils` or `bind-utils` package):

```bash
dig +short lite.duckduckgo.com @1.1.1.1
```

If the addresses differ, add this line to `relay/.env` and run `relay/run.sh` again:

```text
RELAY_DNS=1.1.1.1,9.9.9.9
```

The relay then sends the guest's lookups to those servers. That doesn't help on a network that
intercepts all DNS traffic or blocks the site's addresses directly.

## Trying it on your own computer

You can run the relay next to a locally served Periscope (`bun run web/serve.ts`) without a domain or
TLS. A page served over plain `http://127.0.0.1` is allowed to use `ws://` to localhost. As a normal
user, in the repository folder:

```bash
podman build -t localhost/periscope-relay --build-context c2w=c2w -f relay/Containerfile relay
podman run --rm --name relay-local --cap-drop all --cap-add NET_ADMIN --cap-add SETUID --cap-add SETGID \
  -p 127.0.0.1:8888:8888 localhost/periscope-relay
```

Then open `http://127.0.0.1:8080/?net=delegate=ws://127.0.0.1:8888/`. This has no token, which is
fine on `127.0.0.1` and nowhere else.

If a site won't load for the DNS reason above, add `--dns 1.1.1.1` before the image name.

## Limits

- IPv4 only. The guest has no IPv6 address. TCP, UDP and `ping` work.
- The relay can't accept connections into the guest, so servers inside Periscope aren't reachable
  from outside.
- A page loaded over `https://` (Cloudflare Pages, GitHub Pages) can only use a `wss://` relay. That's
  why the relay needs a domain name and a certificate.
