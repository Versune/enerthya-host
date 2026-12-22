# Enerthya Host

[![Scenes from the Enerthya Host film: a Postgres backup is restored into an isolated copy, compared table by table, and only then marked verified](docs/film-preview.webp)](docs/film-en.mp4)

[Watch the film](docs/film-en.mp4) (54 seconds, with sound) · [em português](docs/film-pt.mp4)

**The self-hosted PaaS that proves your PostgreSQL backups restore.**

One machine, your applications, verified recovery. Deploy a Docker image or a Git repository, with or
without a Dockerfile: the worker waits for the container's HTTP check before it moves domain
traffic, and a managed Postgres backup only earns `verified` after it has been restored into an
isolated database and each table's row count compared.

[![CI](https://github.com/Versune/enerthya-host/actions/workflows/ci.yml/badge.svg)](https://github.com/Versune/enerthya-host/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/Versune/enerthya-host?label=release)](https://github.com/Versune/enerthya-host/releases/latest)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

[Quick start](#quick-start) · [How verification works](#how-verification-works) · [Installation guide](docs/install.md) · [Releases](docs/releases.md)

## Quick start

For the first deploy, use a Linux host you control with ports 80 and 443 available. The installer
starts the panel, the worker and Caddy, and gives the worker access to the host's Docker socket.
Review the [runtime requirements](docs/install.md#running-deploys) first.

```sh
curl -fsSL https://cdn.enerthya.website/install.sh -o install.sh
sudo bash install.sh
```

1. Open [the panel](http://127.0.0.1:8420) on the host and create its first account. For a VPS,
   [forward the panel port over SSH](docs/install.md#opening-the-panel-from-another-machine).
2. In releases with the guided example, go to **Overview → Deploy example app**.
3. When the HTTP check passes, choose **Open example app** to see the NGINX response. The deployment
   log shows the reason if a step fails.

For an earlier release, [create the example app manually](docs/install.md#create-an-app-manually).

See the [installation guide](docs/install.md) for panel-only setup and upgrades, the
[releases page](https://github.com/Versune/enerthya-host/releases) for available versions, and
[docs/releases.md](docs/releases.md) for how releases, changelogs and artifacts are built.
If your first install stalls, [open an issue](https://github.com/Versune/enerthya-host/issues/new)
with the version, platform, step and a relevant log excerpt with credentials removed.

## How verification works

A backup row starts as `scheduled`. The worker runs `pg_dump` for Postgres,
`mysqldump`/`mariadb-dump --single-transaction` for MySQL and MariaDB, `mongodump --archive
--gzip` for MongoDB and a Redis `--rdb` snapshot for Redis, uploads the dump when an
S3-compatible bucket is configured, then restores it into an isolated instance of the same
engine. The backup becomes `verified` only when that restore succeeds and every table has the
same row count it had when the dump was taken; Redis compares the key count and a SHA-256 digest
over every key, type and DUMP value, and MongoDB compares each collection's document count.
Otherwise it stays failed and records the first difference. Postgres counts are taken in the
same snapshot as the dump; MySQL, MariaDB and MongoDB count from the source before the dump and
compare against the restored copy, so writes during the dump fail the check instead of passing a
divergent copy. Each database has its own schedule and
retention window, and the panel shows the recorded history rather than a synthesized verdict.

An application's data folders follow the same rule: the worker archives every folder, restores the
archive into throwaway volumes and compares a sha256 manifest of every file before the row becomes
`verified`. A verified archive can replace the folders on the running application — its containers
stop during the swap and start again afterwards — and the schedule and retention window are set per
application. The archive is taken while the application runs, so a file written at that instant can
land mid-write. A drill is not necessarily where the data lives: when an application runs on one
server and another exists, a scheduled drill restores the archive there instead, so an archive
that only restores where it was taken does not pass unnoticed. When the application has an image
and no host bind mounts, the drill also starts its containers on the restored volumes with its
own env vars and waits for them to come up, so the check covers the application running from the
backup, not just the files. When the environment has managed databases with finished backups, it
restores each of them into a throwaway server on a private network and starts the application there,
so the app runs against the restored data. A database without a finished backup, or one the drill
does not restore yet, is reported and the app is drilled on its own. A container that exits because
it cannot reach something the backup never took is recorded as "not started, needs an external
dependency" rather than as a failed drill, since that is not what the backup was supposed to carry. Each backup is checked on another host once, then at most every 90
days.

The same rule applies to a deploy: a container is moved into service only after its health check
answers 2xx. A release that fails leaves the previous container running. An application that keeps data
is handed over differently: its previous version stops before the new one starts, so only one of them
ever writes, and it is started again if the new one fails.

## Architecture

| Path | Role |
|---|---|
| `apps/web` | Next.js 16 App Router dashboard and thin API. Enqueues work, never builds. |
| `apps/worker` | Separate Node process running BullMQ: builds, deploys, health checks, backups, metrics, cron. |
| `packages/core` | Domain logic — deploy engine, dockerode, ssh2, simple-git, execa, proxy config. |
| `packages/db` | Drizzle schema, migrations and the typed client (Postgres). |
| `packages/ui` | Shared shadcn/ui primitives. |
| `packages/config` | tsconfig presets; no typed env schema yet |

Long deploys, WebSockets and background jobs never run inside a Next route handler.

## Development

Requirements: Node 24 or newer, pnpm 12, and Podman or Docker for the supporting services.

```sh
pnpm install
pnpm dev             # first run creates apps/web/.env with generated secrets
pnpm typecheck
pnpm lint
pnpm test
pnpm build           # standalone server under apps/web/.next/standalone
pnpm start
```

Database commands:

```sh
pnpm db:generate
pnpm db:migrate
pnpm db:studio
```

## Releases

Versions are cut from a `vX.Y.Z` tag: the `Stable release` workflow creates a draft with the
commits since the previous release, then `Release artifact` builds the standalone server and the
container image, attaches `enerthya-host-vX.Y.Z.tar.gz`, `SHA256SUMS` and `IMAGE` (the image
digest published to GHCR), verifies the assets and publishes the draft. A failed run leaves a
draft, never a public release without assets. The daily `Canary release` workflow publishes a
GitHub prerelease with the same assets, without touching `latest` or the CDN. The installer
verifies the archive and pulls the image by digest, with a local build as the fallback. After the
assets are attached, the workflow starts the CDN sync when `CDN_SYNC_TOKEN` is configured; the CDN
also lags behind GitHub by up to about an hour.

Nothing is published by hand, and `./install.sh --version vX.Y.Z` pins an older release.

## Configuration

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `REDIS_URL` | Redis connection string (BullMQ) |
| `BETTER_AUTH_SECRET` | Session signing secret |
| `BETTER_AUTH_SECURE_COOKIES` | Force Secure session cookies when TLS terminates in front of an HTTP base URL. Defaults to on for an `https://` base URL. |
| `ENCRYPTION_KEY` | 32-byte key for AES-256-GCM encryption of secrets at rest |
| `PORT` | Panel port (default `8420` in a source install) |
| `HOSTNAME` | Bind address; keep it loopback unless TLS terminates in front |

## What it looks like

![The deployments screen: claimed by the worker, image ready, container started, health check passed, running](docs/deployments.png)

![Projects: one project, with production and staging environments](docs/projects.png)

## Install options

The installer downloads and verifies the published release, pulls the panel image CI built and
tested from that release by its digest (or builds it from the release when the release names no
image or the host cannot pull it), starts the complete Compose stack (panel, Postgres, Redis, worker
and Caddy), applies the database migrations and installs the `enerthya-host` CLI in
`/usr/local/bin` (set `ENERTHYA_CLI=no` to skip it).

`--check` reports host prerequisites. `--version vX.Y.Z` pins a release. `--bind` and `--port`
control the panel listener, which defaults to `127.0.0.1:8420`. State lives in `/data/enerthya`.
See the [installation guide](docs/install.md) for supported environments, TLS and the upgrade
procedure.

## Status

- Works: pnpm workspace, typed packages, Biome, Vitest, standalone build, container-runtime
  detection, email/password sign-up and sign-in through better-auth, organizations created at
  sign-up, the dashboard shell, and a server registry: the local machine is always the first row,
  remote servers take an SSH key encrypted with AES-256-GCM, and a probe reports the runtime,
  pinning the SSH host key on first connect and refusing a changed one.
- Also works: projects with production and staging environments created in one step, applications
  attached to an environment with a Git repository or an image plus their build settings, which
  an owner or admin can edit later and which apply from the next deployment, and write endpoints
  guarded by the caller's role (owner/admin write, member reads).
- Also works: deployments. Pressing Deploy writes a deployment row and a BullMQ job; the worker
  pulls an image (or clones a repository and builds it), starts the container on a
  published port, waits for its health check, and only then stops the previous container for that
  application. A deployment that fails removes its own container and leaves the old one running.
- Also works: building a repository without a Dockerfile, with Railpack or Nixpacks. They find the
  language and write the plan in a container of their own, away from the worker and its secrets. See
  [Building a repository](docs/builds.md).
- Also works: old images are cleaned up. Each application keeps its last three versions for a rollback;
  what it built before, what a failed deployment built and what a removed application leaves goes.
- Also works: guided first deploy on the Overview, with worker readiness, deployment progress
  and an authenticated preview. The installer starts the worker with the stack; it mounts the
  host's container socket.
- Also works: domains with a generated Caddy config, the certificate issued by the proxy (proven with
  a live DNS record and Let's Encrypt) and `http` redirected to `https`. The worker checks from the
  server whether each domain works, and the panel says what to fix when one does not. Environment
  variables are encrypted at rest with a build-time/runtime split.
- Also works: real-time deploy logs and a web terminal carried over Postgres channels, the shell
  running as a TTY exec in the worker so the panel never holds the runtime socket.
- Also works: preview deployments. With previews enabled and a base hostname saved on an
  application (for example `previews.example.com`), a pull or merge request event from GitHub,
  GitLab, Gitea or Bitbucket targeting the application's branch creates a preview application
  `<slug>-pr-<number>` with its own container, copies the environment variables, adds
  `<slug>-pr-<number>.<base>` as a domain and queues a deployment; later updates to the PR copy
  the parent's current environment variables again and redeploy it on the pull request's branch,
  and closing, merging, rejecting or fulfilling it removes the preview and its data. Removing the
  parent stops every preview's containers and volumes first. Point a wildcard DNS record for the base hostname at the
  application's server; Caddy obtains each preview hostname's certificate. Without wildcard DNS
  the previews do not answer.
- Also works: storage providers. An S3-compatible bucket saved per organization (keys encrypted at rest,
  never returned) becomes the destination of verified database backups; the oldest saved provider is
  active, and the install's ENERTHYA_S3_* environment is the fallback when none is saved.
- Also works: managed Postgres, MySQL 8.4, MariaDB 11, MongoDB 8.0/7.0 and Redis 7.4/7.2
  databases created in one step and reachable by name from the applications of the same
  environment, scheduled backups to S3-compatible storage, each one verified by an actual
  restore, with an interval and a retention window per database.
- Also works: a daily copy of the panel's own database, verified by a restore like any other
  backup. A copy sent to an S3-compatible bucket is restored again from the bucket on its own
  schedule, and the panel says which copies have been restored that way and which have not.
  `install.sh --restore` brings a lost panel back on a new server, given the copy and the
  `ENCRYPTION_KEY`. See [Back up and restore the panel](docs/install.md#back-up-and-restore-the-panel).
- Also works: host metrics (CPU, memory, disk, uptime) and per-container CPU and memory, live and over
  the last hour, day or seven days. The worker stores one sample a minute and drops it after seven
  days; the chart draws the highest of each step and leaves a gap where nothing could be measured.
- Also works: members, roles and invitations.
- Also works: notices of a failed deployment, an application that stops or keeps restarting, memory or
  disk running out (of an application, the server or a remote server), a failed backup (the panel's
  own included) and a domain that stops working, over Discord, a generic webhook and email. Each
  channel chooses what it hears. A failure that lasts is repeated once a day. The worker sends the
  email, so the relay credentials never reach the panel.
- Also works: while an application does not answer, a browser gets a page that says so and tries again
  by itself, in English or Portuguese. What the application itself answers, errors included, is never
  replaced. The panel has its own screens for an unknown address and for a lost database.
- Also works: a service-template catalog — NGINX, Uptime Kuma, Grafana, Gitea, Forgejo, Adminer, Mailpit, IT Tools, pgAdmin, RedisInsight, Whoami and n8n —
  where creating a template stores an image application, encrypts the variables it needs and
  queues the first deployment. The panel reads that catalog from
  `https://cdn.enerthya.website/enerthya-host/templates`; the CDN wins for ids it publishes, and
  the templates shipped with the panel are merged in so they show even before the CDN carries
  them (the templates shipped with the panel are the fallback when the CDN does not answer).
- Also works: private registry credentials per image application. The registry host, username and
  token are stored with the token encrypted at rest and never returned by the API; the worker sends
  the credentials to the registry when it pulls a private image. Leaving the token blank keeps the
  stored one, and clearing the username removes the pair.
- Also works: container output collected while an application serves. The worker tails every serving
  container once a minute and stores new lines under the application's log retention window; the
  Logs page searches both deployment logs and collected container output, by application.
- Also works: memory and CPU limits per application, 512 MB and one CPU unless you change them. A
  deployment that asks for more than the server has is refused before anything stops, and one that
  fails because the memory ran out says so.
- Also works: a deployment that fails keeps the last lines its containers wrote, in its own log, and
  names the exit code when the application does not stay up. It stops waiting after eight restarts.
- Also works: data folders. A folder of an application is kept in a Docker volume across deployments;
  Uptime Kuma, Grafana and n8n from the catalog use one. Removing the application keeps the volume
  unless you ask for the data to go. A backup archives every data folder, restores it into
  throwaway volumes and compares each file before it counts as verified; a verified backup can
  replace the folders on the running application, with a schedule and retention window per
  application.
- Also works: image vulnerability scans. An admin can scan the image the latest deployment produced;
  the worker exports it from the runtime and runs Trivy in a throwaway container without the Docker
  socket, storing severity counts (critical/high/medium/low), how many findings have a fix, and the
  first findings on the application page; an application can also tick "Scan the image after
  every deployment" to queue one automatically after each successful deployment.
- Also works: deployment log search and retention. The Logs page searches stored deployment output
  across every application of the organization, and each application keeps its logs for a set
  number of days (7 by default, 0 keeps them); the worker clears older log text hourly while the
  deployment record and its steps stay.
- Also works: auto-deploy from a push webhook for GitHub, GitLab, Gitea and Bitbucket
  (`/api/webhooks/<provider>/<application id>`). Each provider's signature is verified against the
  application's own secret (HMAC-SHA256 for GitHub, Gitea and Bitbucket, X-Gitlab-Token for
  GitLab), and only a push to the configured branch queues a deployment.
- Also works: scheduled tasks and scripts. A named command runs inside the application's running
  container on a five-field UTC cron schedule, or when an admin presses Run now. Like the web
  terminal it runs inside the container, never on the host, and the last status, exit code and
  output are recorded on the task.
- Also works: Compose workloads. A `docker-compose.yml` in the repository deploys with one entry
  service taking traffic and the rest on the application network. See
  [Compose workloads](docs/compose-workloads.md) for the supported subset.
- Also works: an AI assistant can read the panel through MCP: applications, deployments, logs, domains
  and backups, with a key that expires and opens one organization. A key can also be allowed to deploy
  and roll back; none deletes, changes a setting or reads a stored secret. See
  [Using the panel with an AI assistant](docs/mcp.md).
- Deploys run on the install's runtime, or on a remote Docker host over SSH for a single container,
  with its output, metrics and terminal. A remote server can serve the domains of its applications:
  choose **Serve domains** for it, and the worker runs a Caddy there on ports 80 and 443. See
  [Domains on another server](docs/remote-domains.md). To remove an application whose server is gone
  for good, remove the server first.
  Remote server CPU, memory, disk and uptime can be read on demand; CPU and memory history is kept
  for seven days. Managed databases (Postgres, MySQL, MariaDB) can also run on a ready remote
  server, with backups restored and checked there.
  The worker resumes interrupted steps from database checkpoints.

See `ROADMAP.md` for what has shipped and what is not planned, `CLAUDE.md` for the architecture rules and the stage order,
and `PRODUCT.md` for product truth.

## Security

Secrets are encrypted at rest with AES-256-GCM. External commands run through `execa` argument
arrays, never through a shell string. Every input is validated with zod on both the API and the
form. The panel binds loopback by default, sends nothing to a third party, and refuses
cross-origin state-changing requests.

To report a vulnerability privately, read [SECURITY.md](SECURITY.md). To run the project locally
and contribute, read [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

Apache-2.0. Developed under Versune.
