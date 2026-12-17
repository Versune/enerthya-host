# Roadmap

Enerthya Host is an open-source, self-hosted PaaS built around one claim: a deployment is only as
good as its last verified restore. This roadmap is directional, not a promise of dates; each stage
ships working instead of appearing as a disabled button.

See the [latest published release](https://github.com/Versune/enerthya-host/releases/latest) for the downloadable version and notes.

## Shipped

| Area | What works |
|---|---|
| Foundation | pnpm monorepo, Drizzle schema (28 tables), Biome, Vitest, Playwright, release automation |
| Install | container-first installer: Docker, Postgres, Redis, panel, deploy worker, proxy, migrations and healthcheck; optional `enerthya-host` CLI installed from the same release |
| Installer CI | the workflow stages a release, installs it with Compose, deploys through the real worker, upgrades, and proves a failed upgrade rolls back |
| Published container image | release workflow pushes the tested image to GHCR and attaches its immutable digest as `IMAGE`; v1.6.0 is publicly pullable without authentication |
| Auth | better-auth email/password, organizations, sessions, 2FA-capable schema |
| Dashboard | shell with grouped sidebar, ⌘K palette, dark by default with a light scheme |
| First deploy | guided NGINX example on the Overview, worker preflight, live progress and an authenticated preview |
| Servers | local-first registry, AES-256-GCM SSH keys, runtime probe, host-key pinning |
| Remote deploys | one container on a remote Docker host over SSH, health-checked through the tunnel |
| Domains on a remote server | a Caddy the worker keeps on that server, given only its own routes; it follows the ports after a reboot. Proven against a separate Docker host; a public certificate on a second machine is not proven yet |
| Projects | projects with production/staging environments; writes gated by owner/admin |
| Applications | repository or image attached to an environment, with build type, port and healthcheck path; private registry credentials stored encrypted; unique slug per environment |
| Scheduled tasks | named commands run inside the application's running container on a five-field UTC cron schedule or on demand, with the last status and output recorded |
| Templates | a curated catalog — NGINX, Uptime Kuma, Grafana, Gitea, Forgejo, Adminer, Mailpit, IT Tools, pgAdmin, RedisInsight, Whoami and n8n — that creates an image application, stores its variables encrypted and queues the first deployment |
| Storage providers | S3-compatible destinations saved per organization with encrypted keys; the worker uploads verified backups there and the oldest saved provider wins over the environment fallback |
| Backups | `pg_dump`, a restore into a throwaway server before it counts, and upload to an S3-compatible bucket when configured |
| Data backups | an application's data folders (Docker volumes) archived, restored into throwaway volumes and compared file by file before `verified`; scheduled per application with a retention window, and a verified archive can replace the folders on the running application |
| Managed databases | one-click Postgres, MySQL 8.4, MariaDB 11, MongoDB 8.0/7.0 and Redis 7.4/7.2 with their own volume and a generated password, provisioned by the worker on this machine or on a ready remote server, where their backups are also restored and checked |
| Verified backups | pg_dump, mysqldump/mariadb-dump, mongodump archive and Redis RDB snapshots, each restored into a throwaway instance of the same engine; Postgres/MySQL/MariaDB/MongoDB compare per-table/collection counts, Redis compares key count and a SHA-256 digest over types and DUMP values |
| Metrics | CPU and memory per running container, read on demand, and once a minute into Postgres for seven days; a time nobody could measure is a gap in the line |
| Notifications | Discord, generic webhook or email on `deployment.failed`, `application.failed`, `memory.high`, `disk.high`, `backup.failed` and `domain.failed`, chosen per channel and changeable later; the destination is encrypted at rest |
| Assistant access | MCP over HTTP at `/api/mcp`: reading, and deploying or rolling back when the key was given that permission, with one expiring key per assistant that opens one organization; checked with Claude Code and both generations of the official client: [docs/mcp.md](docs/mcp.md) |
| Companion CLI | `enerthya-host` in `packages/cli`: signs in through the panel and reads applications, deployments, logs, domains, databases and backups through the same MCP endpoint, and deploys or rolls back with a key that lets it: [docs/cli.md](docs/cli.md) |
| Container log | the running container's output, requested over a Postgres channel and tailed by the worker |
| Log search and retention | search stored deployment output and collected container output per organization on the Logs page; the worker collects container lines once a minute; each application chooses a retention window (default 7 days, 0 keeps) and the worker clears older lines hourly |
| Deploy log | Each deployment records every step, from the claim to the swap or the failure |
| Domains | per application, published to a generated Caddy config; TLS is Caddy's job |
| Private repos | per-application ed25519 deploy key, encrypted at rest, used for the clone |
| Preview deployments | pull/merge request webhooks create `<slug>-pr-<number>` applications on the PR branch under a configured base hostname, copy env vars, add a domain, queue a deployment on open/update and remove the preview and its data on close/merge |
| Auto-deploy | push webhook per application for GitHub, GitLab, Gitea and Bitbucket, signature-verified against the application's own secret, branch-filtered |
| Env vars | per application, encrypted at rest, runtime and optional build-time, injected by the worker |
| Deployments | queue, pipeline and history: pull or clone → build the Dockerfile → start → health check → stop the previous container; the worker checkpoints interrupted steps; a failed run records why, and rollback re-runs the previous image that reached running |
| Web terminal | a shell inside the running container, opened from the panel, run as a TTY exec in the worker and carried over Postgres channels |
| Scheduled backups | an interval and a retention window per database, with the upload to S3/R2/MinIO and the restore check done by a sweep in the worker |
| Backup history | per-database records with timestamps, destination, restore verification and recorded checksums |
| Verified restore | the dump is restored into a throwaway server and compared table by table, not just by table count; the per-table counts are stored with the backup |
| Restore into a database | a finished backup is restored into `restore_<backup id>` beside the managed database, compared against the recorded counts, and recorded on the row |
| Restore cleanup | `Drop` on the row removes that database on request, and a 30-minute sweep drops any restore older than `ENERTHYA_RESTORE_TTL_HOURS` (168h) |
| Builds without a Dockerfile | Railpack and Nixpacks, read in a throwaway container and built on this host or another server; the installer CI deploys a Node project with each |
| Compose workloads | `docker-compose.yml` from the repository: one entry service takes traffic, the rest stay on the application network; dependency order, health-gated `depends_on`, per-service rows in the panel, failure cleanup that keeps volumes; the installer CI deploys the documented nginx + redis stack through the real worker and asserts both services healthy |
| Host metrics | CPU, memory, disk and uptime from the machine, polled by the panel over a channel; CPU and memory kept for seven days. A remote server is read on demand from the Servers page over SSH, and the worker keeps seven days of its CPU and memory the same way |
| Email | deployment failures rendered with react-email and sent through SMTP by the worker |
| Team | members and invitations with owner/admin/member roles, the invitation link accepted by the invitee |

## Not planned

- A hosted/SaaS version, billing, or per-seat pricing.
- A CLI as the primary interface; the panel is the product. The companion CLI in `docs/cli.md` is a terminal client for the same MCP endpoint.
- Telemetry, analytics, or third-party requests from the panel.
- Windows-native containers; Windows runs the Linux stack in WSL2.

## Following along

Releases and their notes are on the [releases page](https://github.com/Versune/enerthya-host/releases).
Design decisions live in `DESIGN.md`, product truth in `PRODUCT.md`, and the architecture rules in
`CLAUDE.md`. Issues that challenge the claim — especially around backups and restores — are the
most useful contribution.
