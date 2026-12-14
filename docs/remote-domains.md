# Domains on another server

An application that runs on another server can answer on its own domain there, with HTTPS. The traffic
goes straight to that server; the machine with the panel is not in its path.

## Turn it on

1. Add the server on the **Servers** page and test it until it is ready.
2. Choose **Serve domains** for it. The worker starts a container named `enerthya-proxy` there, a Caddy
   that takes ports 80 and 443. Nothing is installed outside containers and volumes.
3. Point the domain's DNS at **that server**, not at the one with the panel.
4. Add the domain to the application. The certificate is requested from that server, so ports 80 and
   443 have to be open to the internet there.

If another program uses one of the ports, the server's row says which. Stop it, and the proxy starts by
itself within half a minute.

## What the worker does

Every 30 seconds, and whenever a domain or a deployment changes, it makes each of these servers match
the panel:

- **The container.** Started again if it is gone or stopped.
- **The ports.** Docker gives a container another port when it restarts. After a reboot the port of one
  application can become the port of another, so they are read before the domains are sent.
- **The routes.** Caddy keeps them in memory only, and gets them back after a restart.

A deployment moves the traffic before it stops the previous container. If the proxy refuses the new
route, the deployment fails and the previous version keeps serving.

Each server is told about its own domains and no others.

## Turn it off

Remove the domains of the applications there, then choose **Stop serving domains**. The container goes;
the certificates stay in the `enerthya-caddy-data` volume, because Let's Encrypt limits how many it
issues. If the server does not answer, the panel keeps trying and says so.

A server that still has the proxy cannot be removed while it is ready, or the proxy would be left there
with the ports. For one that no longer exists, test it first; it can be removed once it is unreachable.

## Limits

- Docker on Linux over SSH only, with `AllowTcpForwarding yes`, as for remote deployments.
- One proxy per machine. A container named `enerthya-proxy` that belongs to another install, or to the
  same machine added by another organization, is never taken over.
- The certificates are on that server. The panel's backup does not include them; a new server asks for
  new ones.
- A worker that is stopped changes nothing over there: the domains keep answering, until that server
  restarts.

## How it was checked

Against a separate Docker host with its own SSH server, through the real worker code: a port already in
use, two applications on two domains, a new version under constant requests (none failed), a reboot that
swapped the ports of the two applications, turning it off, and a foreign container with the same name.
The certificates there came from Caddy's internal authority. A certificate from Let's Encrypt on a
second machine, with a public DNS record, has not been proven yet.
