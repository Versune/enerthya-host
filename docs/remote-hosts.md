# Remote hosts — plan

Status: milestones 1 (probe, record, show) and 2 (one container on a remote host, no proxy) landed,
with its output, metrics, terminal and removal. Milestone 3 (proxy and domains) landed too, and what it
does is in [remote-domains.md](remote-domains.md); where the two differ, that page is right. Milestones
4 and 5 are not finished. This is the last item
under `Later` in [ROADMAP.md](../ROADMAP.md). Written after
reading `packages/core/src/ssh.ts`, `runtime.ts`, `proxy.ts` and `mounts.ts`, the Servers page and its
API routes, `apps/worker/src/deploy.ts`, `database-worker.ts`, `log-server.ts`, `stats-server.ts`,
`terminal-server.ts`, `proxy-server.ts` and `orphan-sweep.ts`, plus `docker/compose.yml` and
`docs/install.md`, so every step below names code that exists.

## The claim being extended

Today a deployment is one machine: the worker clones or pulls, builds on the daemon behind
`/var/run/docker.sock`, starts the container on a free loopback port, waits for the HTTP health
check, loads a route into the Caddy on `127.0.0.1:2019`, and stops the previous container. Every
address in that sentence is local.

A remote host keeps the claim and moves the machine: the same steps, the same labels, the same
health gate and the same swap, with the Docker API and the proxy on a host the panel already reaches
over SSH. The deploy pipeline should not learn a second pipeline; it should learn a second transport.

## What a remote host is

A `server` row with `isLocal = false`, an encrypted private key and a pinned host key — what the
Servers page already creates and tests. What it does not have today is any use: `application.serverId`
and `database.serverId` exist in the schema and no query reads them, and `deploy.ts` calls
`connectRuntime()` with no argument.

| | Local today | Remote |
|---|---|---|
| Docker API | `DOCKER_HOST`, `/var/run/docker.sock`, or the rootless Podman socket | the host's daemon socket, reached over an SSH channel |
| Proxy | the `proxy` service from `docker/compose.yml`, admin on `127.0.0.1:2019` | a Caddy container on that host, admin reached through the same SSH connection |
| Health check | `fetch("http://127.0.0.1:<hostPort>…")` from the worker | the same fetch, through a tunnel to the host's loopback |
| Volumes | named volumes on the worker's daemon | named volumes on that daemon |
| Build | on the worker's daemon | on that daemon; the build context crosses SSH |

**The transport.** One long-lived `ssh2.Client` per server, cached in the worker by server id. On top
of it, an `http.Agent` whose `createConnection` opens an SSH channel to the daemon socket and hands
the stream to Node's HTTP client; dockerode accepts an `agent` (`docker-modem` stores `opts.agent`
and sets it on every request), so `new Docker({ agent })` is the whole client. One channel per API
request on one SSH connection — not a handshake per request.

**The channel.** `direct-streamlocal@openssh.com` via `client.openssh_forwardOutStreamLocal(socketPath)`,
which ssh2 1.17 implements. It needs an OpenSSH server, which every supported Linux host runs. If the
server refuses it, fall back to `client.exec("docker system dial-stdio")` — the command the Docker CLI
itself runs for `DOCKER_HOST=ssh://`. The socket path comes from the probe (Docker:
`/var/run/docker.sock`; Podman: `/run/podman/podman.sock` or `/run/user/<uid>/podman/podman.sock`), not
from a guess at deploy time.

**Why not `DOCKER_HOST=ssh://` literally.** `docker-modem`, the transport under dockerode, has an ssh
mode that runs `dial-stdio`, but it builds a fresh SSH connection inside every `createConnection`, so
one deploy would authenticate dozens of times; it takes its credentials from `DOCKER_HOST` and
`SSH_AUTH_SOCK`, while the panel's key is decrypted from `server.private_key_encrypted` per use and must
never be written to disk or an agent; and it has no hook for the pinned fingerprint. `DOCKER_HOST` is
also process-wide, and the worker must talk to several hosts at once. So the mechanism is
`DOCKER_HOST=ssh://`'s mechanism, built on the `ssh2` dependency already in
`packages/core/package.json`, with one connection per server and the existing `checkHostKey` in
`hostVerifier`.

**What is not opened.** The Docker API is never exposed over TCP: no `2375`/`2376`, no TLS client
certificates, no `DOCKER_HOST` stored on the server row. The firewall stays closed; SSH is the only
path.

### When the SSH connection drops mid-deploy

- In-flight API calls reject. `deploy.ts` catches, but its cleanup calls use the same dead client and
  fail too. The deployment goes `failed` with the SSH error, and the previous container keeps the
  route because the proxy was never republished.
- The container that may exist is named deterministically (`containerName()`, or the Compose plan) and
  labelled `enerthya.application` and `enerthya.deployment`. The next deploy of that application
  inspects the name, adopts it when it is running, removes it when it is a corpse, and after a
  successful swap stops every other container carrying the application label. A drop costs one failed
  deployment and one retry, not a duplicated stack.
- The reconciler marks a stale attempt failed (`selectStaleDeployments`) and re-enqueues the
  deployment (`selectInFlightDeployments` → `enqueueDeployment(..., { resume: true })`), with the
  30-second attempt heartbeat; the resumed run continues at its first unfinished step, and the
  `deployment_step` rows are what make that safe.
- The worker does not retry inside a step: it cannot know whether `create` or `start` reached the
  daemon. It evicts the dead client, reconnects on the next call, and re-verifies the host key — a
  changed key is a refusal, not a retry.
- Timeouts: `readyTimeout` and `keepaliveInterval`/`keepaliveCountMax` on the SSH client, and a
  `timeout` on the first ping, so a black-holed connection fails in under a minute instead of holding
  a BullMQ slot forever. The other requests have none: docker-modem applies it to silence, and it used
  to abort every build that took longer than 30 seconds.

## Scope: the supported subset

A server row can host deployments when all of these are true. Anything else is refused with a message
naming the reason, not attempted halfway.

| Supported | Notes |
|---|---|
| Docker on Linux over OpenSSH, key auth | the probe records the daemon version and socket; Docker 24 or newer |
| `AllowTcpForwarding yes` in `sshd_config` | the health check goes through it. It is the OpenSSH default; Alpine and some hardened images turn it off. The probe says so |
| `web`, `service` and `compose` applications | the same pipeline, labels and health gate as the local host |
| named volumes | created on that host by the worker; the data stays there |
| domains | served by a Caddy the worker installs on that host |
| logs, container stats, terminal, host stats | over the same SSH connection |
| managed Postgres (last milestone) | provision, backup and restore verification on that host |

Refused in v1, deliberately:

- host bind mounts (`application.volumes`) on a remote application;
- privileged containers, host networking for tenant containers, a mounted Docker socket;
- Podman on a remote host — the socket path and API parity are untested;
- password or ssh-agent authentication — only the stored key;
- moving an application's volumes between hosts;
- two Enerthya installs sharing one Docker host.

## Trust boundary

The existing ones stay: the key is AES-256-GCM encrypted, the host key is pinned trust-on-first-use,
only an admin can add or test a server, and `probeServer` refuses a changed key with the expected and
presented fingerprints.

What changes: that key can start any container on the host — privileged, host network, arbitrary bind
mounts — and `docker inspect` every other container's environment. It is root-equivalent on that
machine, the same trade `install.md` already spells out for the local socket.

Rules that must hold before the first remote deploy:

- **No host bind mounts on a remote host, in v1.** `isPermittedMountSource` is default-deny: only
  `/data/enerthya/apps/<application-id>/...` is allowed, so `/etc`, `/home`, `/mnt`, `/opt` and the
  install root are refused, and the worker resolves symlinks locally and re-checks. On a machine this
  install does not own, none of those paths is known. An application with `volumes` is refused on a
  remote host with a message naming the volume; named volumes (Compose, databases) are fine because
  Enerthya creates them on that daemon.
- **No privileged, no host networking, no socket inside a tenant container.** None of these are in
  `CreateContainerSpec`; keep them out. `network_mode` stays a rejected Compose key.
- **A host receives only its own routes.** Publishing host B's hostnames into host A's Caddy would
  hand the other machine the customer list.
- **Only that application's material crosses the tunnel:** its decrypted env vars, its build args, its
  build context (the repository, minus `.git`), its image tags. Never `ENCRYPTION_KEY`, `DATABASE_URL`,
  `REDIS_URL`, `BETTER_AUTH_SECRET`, the install `.env`, another application's variables or deploy
  key, another server's private key, or a database dump outside its own backup job.
- **Labels are the only handle the sweep trusts**, and the worker builds them; nothing a tenant types
  becomes a label value.
- **One Docker host belongs to one Enerthya install.** `orphan-sweep.ts` removes every
  `enerthya.managed` container whose application row this install does not know. Point two installs at
  one daemon and each deletes the other's containers. Document it as a hard limit; an install-id label
  would need a place to store the id, so it is an open question, not a v1 feature.
- **The remote proxy is not shared.** Adopt a container named `enerthya-proxy` only when it carries
  this install's `enerthya.proxy=<serverId>` label; otherwise refuse and name the conflict.

## Data model

Existing and enough: `server.status` (`pending | ready | unreachable`), `docker_version`,
`host_key_fingerprint`, `last_seen_at`, `port`, `username`, `private_key_encrypted`, `is_local`.
`application.server_id` and `database.server_id` exist with `on delete set null`; neither is read
today.

One migration (`0017_*`), every column nullable, no backfill:

```sql
alter table server add column runtime text;              -- 'docker' | 'podman'
alter table server add column socket_path text;          -- the daemon socket the probe found
alter table server add column last_probe_at timestamptz; -- the attempt, successful or not
alter table server add column last_probe_error text;     -- why it failed, kept for the panel
alter table deployment add column server_id text references server(id) on delete set null;
```

- `docker_version` exists but the runtime name does not: `probeServer` returns `runtime` and `version`,
  and `testServer` persists only the version. The panel cannot say "podman 5.2" today.
- `last_seen_at` keeps its meaning, "last successful probe". The failure reason currently dies with
  the HTTP response; `last_probe_error` is where the panel gets "connection refused" or "host key
  changed".
- `socket_path` is recorded by the probe so a deploy does not guess between Docker's and Podman's
  sockets.
- No enum change; the three statuses are enough.
- No agent version: there is no agent. The daemon version is the only version that matters. A proxy
  container, if present, is found by label, not by a column.

`application.server_id` is enough for **placement**. `null` means this machine, which is exactly what
every existing row means; the application form will write the local row's id explicitly, so new rows
are explicit and old rows keep working. Making it `not null` would need a local server row per
organization and a backfill, and `ensureLocalServer` only runs when the Servers page opens — not worth
it for the first version.

`deployment.server_id` is not redundant. An application can be moved between hosts; logs, the terminal,
rollback and teardown of an older deployment must go to the host where its container actually is, not
where the application points now. It is copied from the application when the deployment row is created
and read by `selectDeploymentTarget`.

`database.server_id` exists; `selectManagedDatabaseForWorker` must return it (it returns only id, name,
engine, version, volume and credentials today).

Deleting a server: `removeServer` deletes the row and the FK turns every application's `server_id` into
null, which would quietly redeploy those applications onto the panel's machine. The local row
(`is_local`) is the install itself — `deleteServer` refuses it and the UI shows it locked instead of
a Remove control. The route must refuse
while any application or database references the server (`selectServerUsage`), naming them. With no
references, removing the row only forgets the key; containers on that host are not touched, and the
panel must say so.

## Deploy path

### Core (`packages/core`)

- `packages/core/src/transport.ts` (new): `connectServerRuntime(target)` returns the existing
  `RuntimeConnection` shape.
  - `isLocal`, or no server, calls `connectRuntime()` untouched, so the current socket fallbacks and
    `DOCKER_HOST` behaviour are preserved.
  - remote builds `new Docker({ agent, timeout })`, where the agent opens
    `openssh_forwardOutStreamLocal` channels on the cached `ssh2.Client`; `address` reads
    `ssh://user@host:port` and `kind` comes from the probe.
  - The cache is per worker process, keyed by server id, with an idle close (`end()` the SSH client)
    and an eviction on any transport error. A failed authentication is never cached.
- `openTunnel(client, host, port)` (same module): a `net.Server` on `127.0.0.1:0` that pipes each
  accepted socket into `client.forwardOut("127.0.0.1", 0, host, port)`, returning `{ url, close }`.
  Used for the health check and the proxy admin API. `forwardOut` is ssh2's direct-tcpip, which
  OpenSSH allows by default.
- `probeServer` grows a daemon check and a socket check. Today `RUNTIME_COMMAND` runs `docker --version`,
  which proves the client is installed, not that the daemon socket is reachable — a server can be
  `ready` and still fail every deploy. The probe should run `docker info --format '{{.ServerVersion}}'`
  (Podman: `podman info --format json`) and `test -S` on the candidate sockets, and `ProbeResult` gains
  `socketPath`.
- `CreateContainerSpec` gains `networkMode?: "host"` for the proxy container. Nothing else in the spec
  changes; it is not exposed to tenants.

### Worker (`apps/worker`)

`deploy.ts` keeps its shape. The diff is:

1. `selectDeploymentTarget` joins `servers` and returns `serverId`, `isLocal`, host, port, username,
   encrypted key, fingerprint, `socketPath` and `runtime`. The worker decrypts the key with the
   existing `decryptSecret`, as it already does for deploy keys.
2. `connectRuntime()` becomes `connectServerRuntime(target.server)`. Every later call — `buildImage`,
   `pullImage`, `ensureNetwork`, `ensureVolume`, `createAndStart`, `waitForContainerHealthy`,
   `listApplicationContainers`, `stopAndRemove`, `execInContainer` — already takes a `Docker` client
   and does not change.
3. The health URL stays `http://127.0.0.1:<hostPort><path>`, which is true on the host. For a remote
   host the `fetch` runs against an `openTunnel` URL while `waitForHealthy` and `isHealthy` keep their
   semantics (2xx only, `redirect: "manual"`). `deployment_service.healthcheck_url` keeps storing the
   host's URL; the panel must not link to it.
4. `publishDomainRoutes` becomes per host: a shared `publishHostRoutes(serverId)` used by the swap, the
   proxy server and teardown. The swap calls it for the deployment's host only.
5. The rollback guard: `presetImage` is a tag on one daemon. If the deployment being rolled back ran
   on a different server than the target today, refuse with a message instead of pulling a tag that
   will not exist.
6. The connection result updates the server row: a successful connect records `ready`, `last_seen_at`,
   `runtime` and the daemon version; a transport failure records `unreachable` and the error. A build
   failure does not change the server's status.

What stays identical, deliberately: container names, the `enerthya.*` labels, one network per
deployment, volumes per application, `127.0.0.1` port bindings, the health gate before the swap, the
stop-after-swap order, and the failure path (new container removed, old one keeps traffic).

What must be built:

- **Proxy on the remote** (next section).
- **Volume placement**: nothing, beyond refusing bind mounts. Named volumes are created on the daemon
  that will use them.
- **A move between hosts.** After the swap on the new host, the old host's containers for that
  application must be stopped and its route dropped. `stopPreviousContainers` only sees the daemon it
  is given, so the deploy must group the application's running deployments by `server_id` and stop
  each on its own host.
- **Teardown across hosts** (done for applications, projects and organizations, and for the sweep): collect the servers that hold resources for the rows being removed
  (`selectApplicationServers`) and act on each. For a removal, an unreachable host fails the job and keeps the row, so the only
  handle on those containers is not lost. For the sweep, a down host is skipped.
- **The sweep** (done): `sweepOrphanResources` loops over `ready` servers, takes `orphan-sweep:<serverId>`
  instead of one global lock, and keeps the same grace window.
- **Databases**: `provisionDatabase`, `deprovisionDatabase` and the backup paths in `backup.ts` use
  `connectServerRuntime` from `database.server_id`.

### Panel (`apps/web`)

- Application form: a server picker, defaulting to "This machine", listing only `ready` servers. The
  posted id is validated against the organization (`serverBelongsTo`), never trusted.
- `ensureLocalServer` checks `hasServers`, so an organization whose first server is remote never gets
  a local row; change it to look for `is_local` and insert one. The picker depends on it.
- Server form: require a private key for a non-local server. Today `privateKey` is optional and a
  keyless row can never be probed.
- Server row: show `runtime`, `socket_path`, `last_probe_at`, and `last_probe_error` when the status is
  `unreachable`.
- Server deletion: refuse while applications or databases reference it; otherwise a confirmation that
  says the key is forgotten and containers on the host are left running.
- Deployment detail: the host the deployment ran on, from `deployment.server_id`.

## Proxy

**Who installs it.** The worker, on the first `web` or `compose` deploy to a host, before the swap. It
creates a `caddy:2-alpine` container named `enerthya-proxy`, host networking, a named volume
`enerthya-caddy-data` at `/data`, and the same bootstrap the Compose file uses: write a Caddyfile with
the `admin 127.0.0.1:2019 { origins http://127.0.0.1:2019 }` block and run Caddy with it. Labels:
`enerthya.managed=true`, `enerthya.proxy=<serverId>`. It is a container, not a package install: it uses
the Docker API already in use, the image tag the install already runs, and leaves nothing outside
containers and volumes.

Ports 80 and 443 belong to the host, so the install is a decision: if they are taken, Caddy exits and
the deploy fails with "the proxy could not start on this host; ports 80 and 443 must be free". After
`createAndStart`, poll `GET /config/` through the tunnel for about 30 seconds; a container that starts
and dies is otherwise reported as started. If a container named `enerthya-proxy` exists without this
install's label, refuse; do not adopt a stranger.

**Who reloads it.** The worker, through a tunnel to `127.0.0.1:2019`, with `publishRoutes` unchanged
except one parameter. `publishRoutes` sends `origin: adminUrl`, and Caddy accepts only the origin in
its bootstrap block — a tunnel on a random local port would present the wrong origin and be refused.
So `publishRoutes(adminUrl, routes, { origin })` defaults to `adminUrl`, and the remote call passes
`http://127.0.0.1:2019`.

**How routes are published without a local Caddy.** `selectDomainRoutes` grows `serverId` from the
deployment that owns the route, and the publisher groups by it: one document per host, built by the
same `caddyConfig`, containing only that host's hostnames and its containers' loopback ports. One
advisory lock per host (`proxy:routes:<serverId>`), so a publish to host A does not wait behind host B,
and a document is never built from a snapshot another publish has made stale. The local host keeps
`CADDY_ADMIN_URL`; a remote host uses the tunnel. `proxy-server.ts` publishes every host on boot and
skips a host whose proxy is not installed yet, with a log line.

**Routes kept outside the panel.** `PROXY_STATIC_ROUTES` on the worker is a JSON list such as
`[{"hostname":"example.com","port":3000}]`. The worker publishes these routes with the panel's domains
on every publish, so a site the panel does not manage survives a restart. An entry that cannot be
routed is left out with a warning in the worker's log, and every other route is still published. A
hostname that is also a panel domain goes to the route in the variable, with the same warning. Change
the variable and restart the worker to apply it. It applies to the local host only, and the routes dial
`127.0.0.1` on the proxy's host network.

Today the query routes `web` and `compose` applications and returns no route when the newest running
deployment is on a remote host, so a promotion to a remote host withdraws the local route. Per-host
publishing must keep that rule: "the newest running deployment" decides which host owns the route, or
an application that moved keeps one on its old host.

**Certificates** are the remote Caddy's: DNS must point at that host and 80/443 must be reachable from
the internet. The panel should say that when a domain is added to an application on a remote server; a
route that loads but serves a TLS error is otherwise invisible until someone opens it. The
`caddy-data` volume on each host is state a restore now has to include.

A Caddy container that restarts (host reboot, crash) comes back with its bootstrap config and no
routes; locally the worker republishes on boot, but a remote host can restart while the worker keeps
running. A periodic republish of each host's routes (every few minutes, one POST) closes that gap for
both topologies.

## Metrics and terminal

All of it goes through the same `connectServerRuntime`; none of it needs a new channel shape, because
the database already knows which container belongs to which deployment.

- **Container stats** (`stats-server.ts`): `selectDeploymentContainer` returns `server_id`; connect to
  that server and `readContainerStats` is unchanged.
- **Logs** (`log-server.ts`): same lookup; `streamContainerLogs` reports stream errors inline and
  notifies `log-server.ts` on end or failure so the follower slot is released immediately instead of
  going quiet until the 5-minute timeout.
- **Terminal** (`terminal-server.ts`): `terminal_start` carries `applicationId` and `containerId`;
  resolve the container's deployment to its server (`selectDeploymentByContainer`) and open the TTY on
  that runtime. The panel is unchanged. The 8-session and 30-minute caps stay; each session is one
  channel on the shared SSH connection, so the cap is per worker, not per host.
- **Host stats** (`host-stats-server.ts`): today it calls `systeminformation` on the worker's machine,
  and `host_stats_request` is a bare request id. The payload becomes `{ id, serverId? }`, and a bare
  string still means this machine. For a remote server the worker runs fixed commands over SSH — `cat
  /proc/loadavg /proc/meminfo`, `df -P -k /`, `nproc`, `cat /proc/uptime`, `uname -sr` — and a pure
  parser turns the text into the same `HostStats` that `readHostStats` produces. `systeminformation`
  cannot read another machine. Remote hosts are Linux; a macOS remote is not supported.
- The overview keeps showing the worker's host by default; the Servers page gets a per-server sample,
  on demand, like today.
- **History** (done): once a minute the metric recorder runs the same fixed commands on every `ready`
  remote server and stores CPU and memory in `server_metric`, kept seven days like `host_metric`. A
  server that refuses or does not answer within 15 seconds leaves a gap for that minute, never a
  guessed value, and never holds the other servers. `/api/servers/[id]/metrics` draws it on the
  Servers page.

## Risks and how they are handled

| Risk | Handling |
|---|---|
| SSH drops mid-deploy | in-flight calls reject, the deployment fails, the old container keeps the route; names and labels let the retry adopt or remove the half-created container; the reconciler resumes at the first unfinished step; the dead client is evicted and the next call re-verifies the host key |
| Two workers deploy to one host | the per-application advisory lock is unchanged, so the same application is never deployed twice; two different applications may deploy at once, which the daemon handles; route publishes are serialised per host (`proxy:routes:<serverId>`); container names and ports are per deployment; the proxy is create-or-adopt by name and label, so a race ends in "already exists", not a second Caddy |
| Stale host key after a reinstall | the pinned fingerprint refuses the connection with the existing message; the deploy fails before touching the host; "Forget key" on the Servers page re-pins; a deploy never forgets it automatically |
| Remote disk full | the build, pull or start fails with the daemon's "no space left on device" before the swap; the previous container keeps traffic; the error is in the deployment log. Before pulling or building, the worker reads `df` where Docker keeps its data on that host and refuses the deployment below 2 GB free, naming the server; a host whose `df` cannot be read is logged and deployed to as before. Images of an application whose row is gone are removed by the orphan sweep on every host after 24 hours; images on an old host after an application moves stay, because retention is per application |
| Remote Docker version skew | the probe stores `docker_version`; `connectServerRuntime` refuses a daemon below the install's minimum (Docker 24, the same `MINIMUM` in `apps/web/lib/runtime.ts`) with the host and version in the message; remote Podman is refused in v1 |
| DNS or TLS not pointed at the remote | the deploy succeeds and the domain does not; the panel says the DNS prerequisite when a domain is added to a remote application; certificate state lives in `caddy-data` per host |
| Two installs on one host | documented as unsupported: the orphan sweep would delete the other install's containers. Not mitigated by code in v1 |
| An application moved between hosts | named volumes stay on the old host; the first deploy on the new host starts empty, stops the old host's containers and drops the old route. The UI must warn; no volume migration is planned |
| A remote host reboots | containers carry `unless-stopped` and the proxy does too; the worker reconnects on the next call; the proxy returns with its bootstrap config, and the periodic republish restores its routes |

## Milestones

1. **Probe, record, show.** `ProbeResult` gains the daemon check and `socketPath`; the migration; the
   Servers page shows runtime, socket, last probe and error; `ensureLocalServer` and the key
   requirement are fixed. No deploy change. Unit tests for the parser and the host-key refusal.
2. **One container on a remote host, no proxy.** Transport and cache, `application.server_id` in the
   form and the target, `deployment.server_id`, the health-check tunnel, the rollback guard. Prove it
   with an image application and no domain: the container is on the remote daemon, the health check
   passes through the tunnel, the previous container is stopped by label. Tests: a fake Docker API
   behind an `ssh2.Server`, plus one e2e against a second daemon.
3. **Proxy and domains.** Install or adopt Caddy on the host, per-host route publish with the origin
   override, a domain on a remote application, a certificate issued there. This is the first milestone
   that needs a real second machine and a DNS record — the local path still lacks the DNS proof, as
   `CLAUDE.md` says.
4. **Observability and teardown.** Logs, container stats, terminal, host stats; the orphan sweep,
   application/project/organization removal and server deletion across hosts.
5. **Databases** (done). `database.server_id` names the host; the panel offers this machine and every
   `ready` remote server, and refuses a server of another organization or one without a recent probe,
   as for an application. Provisioning, removal, backups, restores and dropping a restore all connect
   to that server through `connectServerById`; a removed server is refused, never read as this
   machine, and a server that still runs a managed database cannot be removed. The verification
   server is started on the same host and the dump reaches it through `putArchive`, so no host path
   is shared. The sweep of leftover verifiers visits every `ready` remote server too. The cost: the
   dump crosses the network twice (out of the remote container to the worker, back to the
   verification container), `execCapture` caps a dump at 256 MB, and only applications on that same
   server reach the database by name; the "from the host" address is that server's loopback.

## Open questions

- **Bind mounts on a remote host, forever?** Named volumes only is the safe rule, but a background
  service that reads files from a host directory has no equivalent off-box. Creating and owning that
  directory over SSH is a new privileged operation with its own path rules — worth doing, not in this
  plan.
- **Who installs Caddy?** Settled: the worker, once an admin chooses **Serve domains** for the server,
  never as a side effect of a deployment. The worker, as above, takes ports 80/443 on a machine the operator may
  already use. The alternative is a documented prerequisite (like `install.md` does for the local
  host) that the panel checks and reports.
- **Certificate state.** `caddy-data` on every host is now state a restore must include. Is that the
  panel's backup story, or the operator's?
- **Podman remote.** Streamlocal path discovery, `putArchive` and hijack parity over the transport are
  untested. Keep remote Docker-only for v1?
- **Domainless remote applications.** There is no preview: the panel cannot reach a loopback port on
  another machine. A tunnel through the worker is a new channel; until then a remote application needs
  a domain to be opened.
- **Moving an application between servers.** Images and volumes do not move. Is "redeploy empty"
  acceptable, or does the move need an export/import step?
- **Server deletion as a job.** Refusing while referenced is right, but the host may still hold
  containers after the last row is gone. A `retired` status that keeps the key until a teardown
  succeeds would be safer than deleting the row and forgetting the key.
- **Probe location.** The probe runs in the panel process; in a split install the worker may have
  different egress. The deploy's own connect is the real test, and it updates the row — is that enough,
  or does the worker need its own periodic probe?
