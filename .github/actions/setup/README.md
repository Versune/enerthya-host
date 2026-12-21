# setup

Composite action used by `ci.yml`, `canary.yml` and `release-artifact.yml` to install pnpm/Node
and the workspace dependencies without repeating the pinned actions.

Inputs:

- `node-version` (default `24`)
- `pnpm-version` (default `12.21.0`)
- `install` (default `true`); set to `false` to only install the tools.

The workflow checks out the repository first; this action does not checkout. It runs
`pnpm install --frozen-lockfile` unless `install: false`.
