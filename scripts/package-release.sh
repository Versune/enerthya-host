#!/usr/bin/env bash
# Builds and stages the release artifact tree under dist/stage. The release
# workflow attaches its tarball; the installer-ci job reuses it as a fixture.
set -euo pipefail
cd "$(dirname "$0")/.."

pnpm build

rm -rf dist
mkdir -p dist/stage
cp -a apps/web/.next/standalone/. dist/stage/
mkdir -p dist/stage/apps/web/.next
# The standalone helper links static assets to the build workspace. Package
# real files so the archive works after leaving the runner.
rm -rf dist/stage/apps/web/.next/static
cp -a apps/web/.next/static dist/stage/apps/web/.next/static
# The standalone bundle already carries public/; replace it instead of nesting
# a second copy inside it.
rm -rf dist/stage/apps/web/public
cp -a apps/web/public dist/stage/apps/web/public
# The installer applies these with psql; no migration tool at runtime.
mkdir -p dist/stage/drizzle
cp -a packages/db/drizzle/. dist/stage/drizzle/
# The installer builds this image on the host and runs this stack.
pnpm --filter @enerthya/worker build
mkdir -p dist/stage/apps/worker
cp -a apps/worker/dist dist/stage/apps/worker/dist
cp docker/Dockerfile dist/stage/Dockerfile
cp docker/compose.yml dist/stage/compose.yml
# Optional host command: install.sh copies this to /usr/local/bin/enerthya-host.
pnpm build:cli
cp packages/cli/dist/enerthya-host.mjs dist/stage/enerthya-host.mjs
# A worktree that ran `pnpm dev` carries real secrets in the standalone copy.
# The installer writes its own env; nothing here may ship one.
find dist/stage -type f \( -name '.env' -o -name '.env.*' \) -delete
