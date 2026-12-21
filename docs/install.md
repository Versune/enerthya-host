# Installing Enerthya Host

The Compose stack starts the panel, Postgres 17, Redis 7, the deploy worker and Caddy. Follow
[Running deploys](#running-deploys) for the worker and proxy requirements.

## Requirements

| Host | Containers | Installer |
|---|---|---|
| Linux (Debian/Ubuntu, Fedora/RHEL/Rocky/Alma, Arch, Alpine, openSUSE) | native | `install.sh` |
| macOS | Docker Desktop or colima VM | `install.sh` inside Docker |
| Windows 10/11 | Docker Desktop WSL2 backend | `install.sh` inside WSL2 |

Minimum: 2 GB RAM, 10 GB disk, Docker 24+ with Compose v2. The panel itself uses little; Postgres
and any future databases dominate the disk.

## Linux

```sh
curl -fsSL https://cdn.enerthya.website/install.sh | sudo bash
```

The script and the release packages come from `cdn.enerthya.website`, whose files are in
[enerthya-cdn](https://github.com/Versune/enerthya-cdn). The package is checked against the checksum
on its GitHub release, and is downloaded from GitHub when the CDN is slow or does not have it. The
CDN looks for a new release once an hour.

The script is idempotent: rerunning it upgrades the panel and keeps the data volumes and secrets.
Flags:

| Flag | Meaning |
|---|---|
| `--check` | print OS, Docker and data dir; install nothing |
| `--version v0.3.0` | pin a release instead of latest |
| `--bind 0.0.0.0` | listen on every interface (see TLS below) |
| `--port 8420` | panel port |
| `--url https://panel.example.com` | origin used by better-auth; set it when not using localhost |
| `--restore FILE` | fill a new install from a panel backup; needs the backup's `ENCRYPTION_KEY` |

The panel, deploy worker, proxy and the `enerthya-host` CLI are installed together. The CLI is
copied to `/usr/local/bin/enerthya-host` from the same release; it needs Node.js 24+ on the host to
run. Set `ENERTHYA_CLI=no` when invoking the installer to skip it. Interactive installs also
download the pinned Charmbracelet `gum` helper into `/data/enerthya/tools` (SHA-256 verified) for the
styled banner and emoji; piped or offline runs fall back to plain text.

Layout:

```
/data/enerthya/
  .env               secrets, version, bind and port (0600)
  compose.yml        generated stack
  source/<version>/  verified release, Dockerfile and migrations
  current -> source/<version>
  install-*.log      full installer log
  tools/             cached helper binaries (gum for styled terminal output)
/usr/local/bin/enerthya-host   optional CLI installed from the same release
```

## Windows (WSL2)

Install Docker Desktop with the WSL2 backend, open a WSL2 terminal and run the Linux command. The
stack is Linux containers; Docker Desktop exposes the panel port to Windows automatically at
`http://localhost:8420`. State lives in the WSL2 distro's `/data/enerthya`.

## macOS

Install Docker Desktop or colima and run the same command inside the Docker VM. State lives in
`/data/enerthya` inside that VM; back it up from there.

## Sharing the host

The first install takes names and ports that nothing else on the host uses, and keeps them in `.env`
for every upgrade:

- its Compose project is `enerthya-host`, or `enerthya-host-2` and so on when that name has
  containers or volumes already. Set `COMPOSE_PROJECT_NAME` to choose one;
- Postgres, Redis and the panel use `5432`, `6379` and `8420`, or the next free port from `15432`,
  `16379` and `8421`. Set `POSTGRES_PORT`, `REDIS_PORT` or `--port` to choose them.

So it can run beside the development services of this repository (project `enerthya`), and beside
another Postgres or Redis. Installs made before this keep the project name `enerthya`; do not start
the development services on the same host as one of those.

Only one install per host can run deploys: ports 80 and 443 belong to one proxy. The installer
refuses to start when another proxy already answers at `127.0.0.1:2019`.

## Environment

| Key | Meaning |
|---|---|
| `COMPOSE_PROJECT_NAME` | name of the Compose stack; prefixes its containers and volumes |
| `POSTGRES_PORT`, `REDIS_PORT` | loopback ports of Postgres and Redis |
| `POSTGRES_PASSWORD` | generated; also embedded in `DATABASE_URL` inside Compose |
| `BETTER_AUTH_SECRET` | generated 32-byte secret |
| `ENCRYPTION_KEY` | generated 32-byte key for AES-256-GCM |
| `BETTER_AUTH_URL` | origin users open; must match the browser URL |
| `BETTER_AUTH_TRUSTED_ORIGINS` | comma-separated extra origins (LAN IP, domain) |
| `ENERTHYA_VERSION` | image tag to run |
| `ENERTHYA_BIND` | host interface for the panel port |
| `ENERTHYA_PORT` | host port for the panel |
| `ENERTHYA_S3_ENDPOINT` | S3-compatible endpoint for verified backups (S3, R2, MinIO) |
| `ENERTHYA_S3_BUCKET` | bucket that receives the dumps |
| `ENERTHYA_S3_REGION` | region; `auto` for R2 (default) |
| `ENERTHYA_S3_ACCESS_KEY_ID` | access key |
| `ENERTHYA_S3_SECRET_ACCESS_KEY` | secret key |
| `ENERTHYA_SMTP_HOST` | SMTP relay for email notifications |
| `ENERTHYA_SMTP_PORT` | relay port; 587 (STARTTLS) by default, 465 implies implicit TLS |
| `ENERTHYA_SMTP_SECURE` | `true` forces implicit TLS, `false` forces STARTTLS; leave it unset to follow the port |
| `ENERTHYA_SMTP_USER` | relay user, when the relay needs one |
| `ENERTHYA_SMTP_PASSWORD` | relay password |
| `ENERTHYA_SMTP_FROM` | envelope sender, e.g. `Enerthya <panel@example.com>` |

The worker container receives these values; a key left empty is a feature switched off, not a
crash.

Backups are sealed at rest with AES-256-GCM under `ENCRYPTION_KEY`, the same key that encrypts
env vars. Keep that key: a sealed backup cannot be restored without it. Backups written before
this release are stored as they were and still restore. With the five `ENERTHYA_S3_*` values set, a verified backup is uploaded and the local copy is
removed; the row records `s3://<bucket>/<key>`. Without them the dump stays in the `backups`
volume (`<project>_backups`), which survives recreating and upgrading the worker — but lives on
the same host as the database it protects, so it covers a bad deploy, not a lost machine. Set the
S3 values for anything you mean to keep.

Email uses one relay for the whole install: failure notices and team invitations both leave
through it. With `ENERTHYA_SMTP_HOST` and `ENERTHYA_SMTP_FROM` set, an invited address receives
the invitation link and an email channel receives the failure notices. Without them
the panel still creates the invitation and shows the link on the Members screen, and the worker
logs that it skipped the send.

A working invitation relay, for reference:

```sh
ENERTHYA_SMTP_HOST=smtp.example.com
ENERTHYA_SMTP_PORT=587
ENERTHYA_SMTP_USER=panel@example.com
ENERTHYA_SMTP_PASSWORD=the-relay-password
ENERTHYA_SMTP_FROM=Enerthya Host <panel@example.com>
```

Five worker knobs are settable the same way: `ENERTHYA_RESTORE_TTL_HOURS`, how long a restored
database is kept before the sweep drops it (default `168`); `ENERTHYA_TRIVY_IMAGE`, the scanner
image (default `aquasec/trivy:0.58.2`, point it at a mirror); `ENERTHYA_BACKUP_DIR`, where
application and database backups are written (default `/data/enerthya/backups` — keep it inside
that mounted volume, or update the volume too, or backups will not survive a rebuild);
`ENERTHYA_ORPHAN_GRACE_MS`, the grace period in milliseconds before an orphaned backup is removed
(default `900000`, 15 minutes); and `LOG_LEVEL` (`info` by default).

The orphan sweep runs in dry-run by default (`ENERTHYA_ORPHAN_SWEEP=dry-run`): it logs what it
would remove and changes nothing. Set it to `on` only after watching a few days of that log, so a
container or volume that is still in use is not deleted during a failed deploy.

## Back up and restore the panel

The deploy worker copies the panel's own database every day and keeps the last 14 copies. Each one
is restored into a throwaway server and compared table by table before it counts. The account that
set up the install finds them under **Panel backup**.

A copy that is sent to a bucket is restored again from the bucket on its own schedule: the oldest
copy that has not been yet, once it is at least a day old. The page says which copies were restored
that way and when, and which are waiting or failed; a failed drill is reported once a day until a
later one succeeds. That is what proves the copy in the bucket is still the database it was made
from, since the database itself has moved on by then.

A copy does not help alone:

- **Store `ENCRYPTION_KEY` somewhere else**, such as a password manager. It is in the `.env` of the
  install and never in a copy. Without it the secrets inside cannot be opened.
- **Get copies off the machine.** Without the `ENERTHYA_S3_*` values they stay in the `panel-backups`
  volume of the same host. Set those values, or download a copy from the page.

On a new server, run the installer of the same version or a later one:

```sh
sudo ENCRYPTION_KEY='the key' bash install.sh --restore enerthya-panel-….dump
```

It refuses an install that already has accounts, and a key that does not match the copy. Afterwards
everyone signs in again (sessions are not copied), the CPU and memory history starts over, and each
application needs a new deployment.

Not in the copy: the volumes of applications, and the data of managed databases. Those databases come
back as entries without a server behind them; create a new one and restore its own backup into it.

## Recover access to the panel

A local install has no mail server, so there is no "forgot password" link. If the administrator's
password is lost, reset it from the host that runs Docker, with the release tarball or checkout
extracted and Node 24 available:

```sh
node apps/web/scripts/reset-password.mjs you@example.com
```

It asks for the new password twice (never echoed), hashes it with the same function the panel uses,
and updates that account's credential row. It prints the sign-in address, `8420` by default; set
`ENERTHYA_URL` when the panel is bound elsewhere.

It changes nothing and exits non-zero when the email has no account or the two entries differ.

The worker runs the same command — it has the Docker socket and runs as root, so no Node is needed
on the host:

```sh
docker compose --env-file /data/enerthya/.env -f /data/enerthya/compose.yml \
  exec worker node /app/apps/web/scripts/reset-password.mjs you@example.com
```

That works with whatever Compose project name the install chose, because the project name is in
`.env`. From another directory, add `--project-name <name>` or use the container name from
`docker ps`.

Use the worker rather than the panel: only the worker has the socket. On the host the script needs
Node 24 and the release tarball or checkout extracted.

When the install has a relay configured, the sign-in page's **Forgot password?** link emails a
single-use link instead; updating the password ends the install's other sessions. Without SMTP
there is nothing to send, so use one of the commands above.

## Opening the panel from another machine

The installer binds the panel to loopback by default. From your workstation, open a tunnel to the
server and keep it running while you use the panel.

```sh
ssh -L 8420:127.0.0.1:8420 USER@HOST
```

Then open [the panel](http://127.0.0.1:8420) in your local browser. For a public panel hostname,
follow [Exposing it on a VPS](#exposing-it-on-a-vps).

## Running deploys

One command installs the complete stack: the panel, the deploy worker and Caddy. Reserve ports 80 and
443 on a Linux host you control. The worker mounts `/var/run/docker.sock`, which is equivalent to
root on the host; install only on a machine you control and treat the panel as having that
privilege.

The installer writes `COMPOSE_PROFILES=runtime` to `.env` and starts the worker and proxy services:

- it runs the same image with `command: ["node", "apps/worker/dist/index.cjs"]`;
- it mounts `/var/run/docker.sock` and uses host networking, because the containers it starts
  publish their ports on the host's loopback;
- Postgres and Redis are published on `127.0.0.1` only, for the worker to reach them;
- the **`proxy`** service (Caddy) takes `:80` and `:443` on the host, routes each domain the panel
  knows about to the port its deployment published, obtains the certificate itself and redirects
  `http` to `https`.

To try a deployment, create the first account and choose **Overview → Deploy example app** on a
release that includes the guided example. Watch the worker start the NGINX container
and check its HTTP response, then choose **Open example app**. The preview uses your panel
session. For a domain, point DNS at the host and configure it on a running web application.

Anyone able to execute a container through that socket can mount the host's filesystem and read
every secret on the machine, including `/data/enerthya/.env`.

Turn the worker off by removing `COMPOSE_PROFILES` from `.env` and running
`docker compose ... up -d --remove-orphans` — deployments then queue until a worker exists.

### Create an app manually

In **Projects**, create a project. In **Applications**, choose **Create an application** and
select its production environment. Set **Source** to **Docker image**, use `nginx:1.28-alpine`,
set the application port to `80`, and use `/` for the health check. Create the application, choose
**Deploy**, then open **Deployments** to check the result and read the worker log.

### Host bind mounts

A background service can mount host files, but only from its own directory:
`/data/enerthya/apps/<application-id>/...`. Other host paths (`/mnt`, `/opt`,
`/etc`, the install `.env`) are denied by default, and the application directory
itself is not mountable. The worker resolves symlinks and re-checks the target.

If an existing application has a mount outside that directory, its next deploy is
refused with the path. Move the data under the application directory (or use a
named volume / one of its data folders) and update the mount, or remove the
volume; there is no automatic move.

## Exposing it on a VPS

Default is loopback. For a domain, terminate TLS in Caddy, Traefik or nginx and proxy to
`127.0.0.1:8420`, then reinstall with `--url https://panel.example.com` so the session cookie and
redirects use the public origin. Opening the port directly with `--bind 0.0.0.0` works for a quick
test but sends credentials over plain HTTP.

## Upgrade and uninstall

- Upgrade: back up the data volumes and keep a copy of `.env` and `compose.yml`. Rerun the
  installer, with `--version` to pin a release. The saved bind, port, public URL and extra trusted
  origins carry over. Pass a flag to change a setting explicitly. The installer verifies the
  release checksum, applies migrations and checks Postgres and Redis from the new panel on a
  spare loopback port. The installer restores the previous environment and Compose files if
  starting the new version or checking its readiness fails. It checks the previous panel after
  restarting it. Rollback keeps the database schema at the latest applied migration. The panel
  checks `cdn.enerthya.website/versions.json` for a newer release and shows the install owner a
  notice with the upgrade command when one exists; an offline panel ignores the check.
- After an upgrade that worked, the release before it stays and older ones are removed: their image and
  their folder in `source/`.
- Uninstall: `docker compose --env-file /data/enerthya/.env -f /data/enerthya/compose.yml down`
  removes the containers but keeps the volumes; add `-v` to delete the data. Remove
  `/data/enerthya` for a full reset.

## Recovery checklist

A backup you have not restored is a hope. Restore one on a scratch install and time it; that is
the only test that counts.

- **Before first use:** the worker copies the panel database daily (14 copies, each restored into
  a throwaway server and checked). Those copies do not include application volumes or managed
  databases, so back those up separately. Keep `ENCRYPTION_KEY` off the install and get copies
  off the machine.
- **Before every update:** the installer takes `/data/enerthya/pre-migrate-<timestamp>.dump` before
  the first migration and restores it if the new panel fails to start. Keep the file; a rollback
  loses anything written after the dump. If the update fails another way, restore the dump
  manually.
- **After an update:** open the panel and one application. If the new panel does not come up, the
  installer rolls back the code/config and the dump; check both before changing anything else.
- **Lost access:** reset the password through the worker (see "Recover access to the panel"). If
  the panel or worker is down, start them from the install directory. If the database is damaged,
  restore a dump into a scratch install rather than guessing on the live one.
- **Disk:** `ENERTHYA_ORPHAN_SWEEP` is dry-run by default; watch the log for a few days before
  switching it on, and watch the volume app backups fill.

## Troubleshooting

| Symptom | Check |
|---|---|
| Panel unhealthy | `docker compose --env-file /data/enerthya/.env -f /data/enerthya/compose.yml logs panel` |
| Postgres not ready | `... logs postgres`; `POSTGRES_PORT` in `.env` must be free on the host |
| Login redirects to the wrong host | `BETTER_AUTH_URL` and `BETTER_AUTH_TRUSTED_ORIGINS` in `.env` |
| Docker permission denied | the installer uses root; for manual runs add your user to the `docker` group |
| Deploy stays `queued` | no worker is running: check `docker compose --env-file /data/enerthya/.env -f /data/enerthya/compose.yml logs worker` and that `COMPOSE_PROFILES=runtime` is in `.env` |
| Worker restarts on boot | `docker compose ... logs worker`; the socket must exist at that path |
