# Contributing

Thanks for taking the time. This is a small, single-maintainer project; the most useful
contributions are bug reports with a reproduction, documentation fixes, and small, focused pull
requests.

## Before you start

- Open an issue before a large change. It is cheaper to agree on the shape first.
- Keep a pull request to one change. A fix and a refactor in the same branch are hard to review.
- Do not add a dependency for something the standard library or an existing package already does.
- A missing capability is stated, not half-built. Read "Not in scope" below before proposing one.

## Development

Requirements: Node 24 or newer, pnpm 12, and Docker or Podman for Postgres and Redis.

```sh
pnpm install
pnpm dev             # panel on http://localhost:3000; creates apps/web/.env on first run
pnpm dev:worker      # BullMQ worker; needs Redis and the container runtime
```

The development services are in `docker-compose.yml`. `pnpm dev` creates development secrets in
`apps/web/.env` and `apps/worker/.env`; both files are ignored and must stay that way.

## Checks

Run these before opening a pull request:

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

The end-to-end suite needs Postgres and Redis: `pnpm --filter @enerthya/web test:e2e`. Do not mark
a check as passing in the pull request template if you did not run it.

## Architecture rules

`CLAUDE.md` has the full list. These reject a change immediately:

- A Next route handler authenticates, validates and enqueues. It never builds or deploys.
- Long-running work belongs in `apps/worker`.
- Every secret is encrypted with AES-256-GCM. Never store or return plaintext.
- Every external command goes through `execa` with an argument array. No `sh -c`, no shell string.
- Every input is validated with zod on the API and on the form, using the same schema.
- No telemetry, analytics, external fonts or third-party scripts in the panel.
- TypeScript strict, no `any`.
- Deploys and backups are idempotent: a retry must not create a second container or backup.

## Commits and pull requests

- Branch from `main`; open the pull request against `main`.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/): `feat:`,
  `fix:`, `docs:`, `test:`, `chore:`. They decide the next version.
- Fill the pull request template, including the checks you actually ran.
- A change in behaviour updates the documentation in the same pull request.

## Not in scope

Nixpacks and Docker Compose builds, Windows-native containers, a hosted/SaaS version, billing,
and a CLI as the primary interface. They are refused with an explicit message or documented as a
limitation, never left as a disabled control.

## Security

Do not open a public issue for a vulnerability. See [SECURITY.md](SECURITY.md).

## Licence

Contributions are accepted under the Apache-2.0 licence in [LICENSE](LICENSE).
