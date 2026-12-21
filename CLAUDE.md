# Enerthya Host — working notes for Claude

## What this is

An open-source, self-hosted PaaS in the Coolify class. You connect servers, point at a Git
repository or a Docker image, and the platform runs the build, the deployment, the domain, the
TLS certificate, the logs, the backups and the monitoring.

The earlier single-machine panel (one local administrator, no database) has been replaced:
accounts, sessions and organizations are better-auth rows in this install's Postgres. The
paper-and-ink styling in `panel.css` is still what the auth screens wear; the dashboard shell
replaces it in Stage 5.

Status and scope are documented in `README.md` and `ROADMAP.md`. The local worker runs image and
Dockerfile deployments and verifies managed Postgres backups in isolated restore instances.
Use evidence from a real run in user-facing claims.

## Architecture — the boundary is not negotiable

```
apps/web       Next.js App Router dashboard + thin API. Never builds, deploys or waits on SSH.
apps/worker    Separate Node process. BullMQ consumers: builds, deploys, health checks,
               backups, metrics, cron. Anything long-running lives here.
packages/core  Domain logic: deploy engine, dockerode, ssh2, simple-git, execa, proxy config.
packages/db    Drizzle schema, migrations and the typed client. Postgres.
packages/ui    Shared shadcn/ui primitives, consumed by apps/web.
packages/config tsconfig presets; no typed env schema exists yet.
```

- Postgres and Redis are required services. Redis is BullMQ's transport, never a cache of truth.
- A Next route handler authenticates, validates and enqueues. It does not run a build.
- The worker is idempotent and resumable: a deploy interrupted mid-step resumes, never restarts
  from a half-state.
- The reverse proxy (Caddy or Traefik) is generated from config. SSL is the proxy's job; we never
  reimplement ACME.

## Commands

```sh
pnpm install           # install the whole workspace
pnpm dev               # http://localhost:3000 (web only)
pnpm dev:worker        # BullMQ consumer for the deployment queue (needs Redis)
pnpm build             # standalone Next build
pnpm start             # run the standalone server
pnpm typecheck         # tsc --noEmit in every package — must pass before any commit
pnpm lint              # biome check .
pnpm lint:fix          # biome check --write .
pnpm test              # vitest in every package that has tests
pnpm db:generate       # drizzle-kit generate (packages/db)
pnpm db:migrate        # apply migrations
pnpm db:studio         # drizzle studio
```

Node 24+, pnpm 12 (`packageManager` is pinned). Podman or Docker for the dev services.

Environment: `DATABASE_URL`, `REDIS_URL`, `BETTER_AUTH_SECRET`, `ENCRYPTION_KEY` (32 bytes,
AES-256-GCM), plus `PORT`/`HOSTNAME` for the panel. The worker finds the container runtime through
`DOCKER_HOST` (unix:// or tcp://), falling back to `/var/run/docker.sock` and the rootless Podman
socket; Podman needs `podman system service` running. `CADDY_ADMIN_URL` (default
`http://127.0.0.1:2019`) is where the worker loads the generated proxy config. Typed validation is not
implemented yet: `packages/config` holds the shared tsconfig presets, and each caller still reads
`process.env.*` directly.

## Security invariants — do not weaken

- **Secrets at rest** (env vars, SSH private keys, registry credentials, S3 keys) are encrypted
  with AES-256-GCM using `ENCRYPTION_KEY`. Never stored plaintext, never returned by an API.
- **No shell interpolation.** Every external command goes through `execa` with an argument array.
  A user-supplied value never becomes part of a shell string, a `sh -c`, or a proxy config line
  without escaping at the point of generation.
- **Every input is validated with zod** — on the API and on the form, both. The form schema is
  the API schema, imported from `packages/core`, not duplicated.
- Session cookies are HttpOnly and SameSite=Lax at minimum; state-changing requests still check
  origin. There is no local-password fallback once better-auth is in.
- **`/api/mcp` reads, and acts only with permission.** It authenticates by access key, never by session,
  and the organization comes from the key. Deploying and rolling back need `can_deploy` on the key and
  an owner or admin behind it, both checked on every request. A tool that does more needs a permission
  of its own, and no tool returns a decrypted secret. Keys are stored as a hash and always expire.
- Deploy operations are idempotent. A retried job must not create a second container, a second
  certificate, or a second backup.
- No telemetry, no analytics, no external font or script in the panel itself.
- TypeScript strict, no `any`. `pnpm typecheck` failing is a broken build, not a warning.

## Layout while the migration is in flight

```
apps/web/app/          `/` (dashboard), `/sign-in`, `/sign-up`
apps/web/app/api/      auth/[...all] (better-auth), health, runtime
apps/web/lib/          auth.ts (server instance), auth-client.ts, validation/, runtime.ts
apps/worker/src/       BullMQ consumer: clone, build, start, health check, swap
packages/core/src/     domain logic; `toSlug` is the first shared primitive
packages/db/src/       Drizzle schema, migrations and every query (Postgres)
DESIGN.md              the design system — dark by default, with a light scheme
PRODUCT.md             product truth
install.sh             standalone installer; expects the monorepo layout and pnpm
```

## Design direction

Dark is the default, with a light scheme on the same tokens; shadcn/ui is the component base, and
custom CSS stays minimal. `DESIGN.md` is the source for tokens, components and rules: no gradients,
shadows only from its structural vocabulary, and no colour used as decoration. Two pointer/surface
effects are allowed: a colourless card spotlight and a frosted sticky topbar; both are pointer
enhancements and fall back to a plain surface for touch or reduced motion. Status colours mean a
state and only a state.

Copy is English, technical, and states what is true. A missing capability says so instead of
showing a disabled control.

## Roadmap, in order

1. ~~Monorepo structure and configs~~ (done)
2. ~~Complete Drizzle schema~~ (done; migrations 0000–0003)
3. ~~Dev `docker-compose.yml`~~ (done)
4. ~~better-auth with the organizations plugin and RBAC~~ (done: API routes enforce owner/admin;
   after the first account, registration needs the invitation link)
5. ~~Dashboard shell~~ (done)
6. ~~Servers over SSH~~ (done: encrypted key, probe, host-key pinning)
7. ~~Projects, environments, applications~~ (done: source, build type, webhook, deploy key)
8. ~~Deploy pipeline~~ (done: clone → build the Dockerfile → health check → swap → rollback;
   Compose stacks deploy within the subset in `docs/compose-workloads.md`; Railpack and Nixpacks
   build a repository without a Dockerfile, read in a throwaway container: `docs/builds.md`)
9. ~~Domains and automatic SSL through the generated proxy~~ (done with Caddy; proven against a live
   DNS record and Let's Encrypt; the worker checks each domain and records why one does not work)
10. ~~Env vars, encrypted, build-time vs runtime~~ (done)
11. ~~Real-time logs (SSE/WebSocket) and the web terminal~~ (done: deploy log and container
    output over SSE; the shell runs as a TTY exec in the worker, carried over Postgres channels)
12. ~~One-click databases with scheduled backups to S3/R2/MinIO~~ (done: provisioned Postgres,
    verified backups, a schedule and retention window per database)
13. ~~Metrics per container and per server; notifications (Discord, email, webhook); templates~~
    (done: live metrics and seven days of history, three notification transports, and a template catalog that creates an
    image application, stores its variables encrypted and queues its first deployment)
14. ~~Invitations and member management screens; zero-downtime handover and resumable deployments.~~
    (done)
15. ~~The rest of remote hosts (`docs/remote-hosts.md`)~~ (done: host usage read on demand and kept
    for seven days, the orphan sweep across every ready server, a disk check before each remote
    deployment, and managed databases with verified restores on a remote server)

Each stage ships working. A placeholder is not a stage.

## CI and repository

- `main` is the default branch; work happens on feature branches and lands through PRs.
- `CI` runs install, lint, typecheck, unit tests, build and the Playwright suite.
- Stable releases are cut from a `vX.Y.Z` tag (or dispatch) by `stable-release.yml`: it checks
  the tag, creates a **draft** with the commits since the previous stable tag + Full Changelog,
  then triggers `release-artifact.yml` with `publish=true`. The artifact verifies the exact three
  assets (`enerthya-host-vX.Y.Z.tar.gz`, `SHA256SUMS`, `IMAGE`), publishes the draft and starts
  the CDN sync. A failed run leaves a draft, never a public release without assets. Do not create
  releases or assets by hand.
- `canary.yml` runs daily at 06:41 UTC and on manual dispatch; it publishes a GitHub prerelease
  (`canary-...`) with the same assets, does not touch `latest`, and does not update the CDN.
- `canary-prune.yml` keeps the ten newest canaries and deletes older releases/tags; it also
  deletes drafts older than seven days. Manual runs default to a dry run; the schedule prunes.
- The artifact workflow pushes the tested image to GHCR and attaches its digest as `IMAGE`, then
  starts the sync of `Versune/enerthya-cdn` with `CDN_SYNC_TOKEN` (a fine-grained PAT with
  **Actions: write** on that repository). Without it the CDN still finds the release within ten
  minutes on its own schedule.
- Commit messages are Conventional Commits; stable notes list all commits since the previous tag.
  The version is cut by a tag/dispatch, not by commit volume; a release can contain many small
  commits. A tag is cut when a slice is worth shipping, not after every merge.
- CodeQL uses **GitHub's default setup**. Do not add `.github/workflows/codeql.yml`: an advanced
  configuration cannot upload alongside the default setup.
- Dependabot updates npm and Actions weekly and groups dev minors.
- Do not push before the user has reviewed the branch.
- `.impeccable/` is tooling state and must never be committed.

## Things that burned us

- A marketing site was built and discarded before this repository: the product opens into the
  panel, not into a landing page.
- The previous product was a Python CLI; its code is archived outside this repo. Do not copy
  behavior from it without re-verifying.
- The npm-era layout (root `app/`, `npm ci`, `package-lock.json`) is gone. Do not reintroduce a
  second package manager or a root-level Next app.
- Secrets left in `.env` files that get committed are a repeat offender: `.env*` stays ignored
  and every new secret is read through `packages/config`.
