# Releases

Enerthya Host is released with [release-please](https://github.com/googleapis/release-please)
and a small artifact workflow. The goal is that a release is reproducible, its assets are
verified, and the changelog shows every meaningful commit — not only features and fixes.

## The path from `main` to a release

1. **Conventional commits on `main`.** release-please reads the commit history and decides the
   next version: `fix` patches, `feat` minors, breaking changes majors (with the project's
   pre-major rules). `test`, `docs`, `chore`, `refactor`, `style`, `build` and `ci` are part of
   the changelog too.
2. **Release pull request.** release-please opens or updates a release PR with the new version,
   the changelog and the manifest bump. Merging that PR tags the release and publishes the
   GitHub release.
3. **Artifact build.** `.github/workflows/release-artifact.yml` runs on the release being
   published. It first runs the full check suite (lint, typecheck, tests), then verifies the
   tag matches `package.json`, stages the release, builds the Docker image from the staged tree,
   publishes the image by digest, creates the archive with reproducible metadata, attaches
   `enerthya-host-vX.Y.Z.tar.gz`, `SHA256SUMS` and `IMAGE`, and verifies the asset set.
4. **CDN.** For stable releases, the workflow starts the CDN sync (and the CDN's ten-minute
   schedule is the fallback). The CDN only copies stable, non-draft, non-prerelease releases
   that have both the archive and its checksum; it keeps the three newest and updates
   `versions.json`/`latest`.

The artifact workflow can be rerun manually for an existing tag
(`Release artifact` → `workflow_dispatch` → tag). It reattaches the same three assets with
`--clobber` and re-runs the checks.

## Changelog sections

`release-please-config.json` declares a section for every conventional type we use:

| Type | Section |
| --- | --- |
| `feat` | Features |
| `fix` | Bug Fixes |
| `perf` | Performance Improvements |
| `revert` | Reverts |
| `test` | Tests |
| `docs` | Documentation |
| `chore` | Chores |
| `refactor` | Code Refactoring |
| `style` | Styles |
| `build` | Build System |
| `ci` | Continuous Integration |

That is why a release can contain 30+ small commits and still have a readable changelog: the
commits are grouped by type, not collapsed into one line. The project prefers small logical
commits; release PRs may therefore carry many of them.

## Artifacts

Each stable release carries exactly three assets:

- `enerthya-host-vX.Y.Z.tar.gz` — the staged tree the installer unpacks (panel, worker, CLI,
  Dockerfile, Compose, drizzle, static assets).
- `SHA256SUMS` — the checksum of the archive.
- `IMAGE` — the `ghcr.io/versune/enerthya-host@sha256:...` digest of the published image.

Verify an archive before installing:

```sh
curl -fSLO https://github.com/Versune/enerthya-host/releases/download/vX.Y.Z/enerthya-host-vX.Y.Z.tar.gz
curl -fSLO https://github.com/Versune/enerthya-host/releases/download/vX.Y.Z/SHA256SUMS
sha256sum -c SHA256SUMS
```

Check the image digest:

```sh
DIGEST=$(cat IMAGE)
docker pull "ghcr.io/versune/enerthya-host${DIGEST}"
```

The artifact job fails if the tag does not match `package.json`, if the staged tree is missing
a path the installer needs, if the server does not answer `/api/health`, or if the release does
not carry exactly the three assets.

## Canary and prereleases

`.github/workflows/canary.yml` runs daily at 06:41 UTC and on manual dispatch. It runs the
same checks, stages/boots the artifact, builds and pushes a canary image, and publishes a
GitHub prerelease (`canary-<timestamp>-<run_id>`) with the archive, `SHA256SUMS` and `IMAGE`.

A canary is not a stable release: it does not move `latest`, does not update the CDN (the CDN
sync skips prereleases) and does not create a stable version. Use its assets to test; the
stable path remains release-please + `release-artifact.yml`. The canary notes list the commits
since the last stable tag and a compare link.

## CDN and prereleases

The CDN sync script (`Versune/enerthya-cdn`) selects releases that are not drafts or
prereleases and that have both the archive and `SHA256SUMS`; it keeps the three newest and
updates `files/versions.json` and `files/releases.json`. A GitHub prerelease therefore stays
on the GitHub release and does not become the CDN `latest`. This process does not create
canary/prerelease releases; if that changes, the CDN filter and the `versions.json` semantics
need a deliberate change, not just a new workflow.

## Checks and troubleshooting

The `Release check` workflow runs on changes that can affect releases: shell syntax and
shellcheck for the scripts, tests for the asset/tag verifiers, tests for the release-config
checker, and the config itself.

- **Tag mismatch:** the release PR version and the git tag must agree; the artifact job stops
  before building.
- **Missing/extra asset:** the verifier compares the exact set (`IMAGE`, `SHA256SUMS`,
  `enerthya-host-vX.Y.Z.tar.gz`); rerun the artifact workflow for the tag after fixing the
  release.
- **CDN not updated:** the sync runs every ten minutes and can be started manually in
  `Versune/enerthya-cdn`; without `CDN_SYNC_TOKEN` the schedule still picks the release up.
- **No release PR:** check that the commits are conventional and that the release-please
  workflow/permission is intact; a `test:`/`docs:` commit still counts for the changelog now.

## Quick verification

For a local check of an unpacked release:

```sh
sha256sum -c SHA256SUMS
tar -tzf enerthya-host-vX.Y.Z.tar.gz | sed -n "1,20p"
```

For a published release, download the archive and checksum from the release page, verify the
checksum, then compare the image digest in `IMAGE` with the one shown by `docker pull`/GHCR.

## FAQ

**Why exactly three assets?**
The installer needs the archive and its checksum; the image is pulled by digest from GHCR. Extra
assets are useful for debugging, but the release contract stays small and the verifier can
enforce it.

**Why does the CDN not show a prerelease?**
The CDN is the stable distribution channel. Its sync script skips drafts/prereleases and only
publishes releases with both the archive and checksum, so a test build cannot become `latest`.

**Can I rerun an artifact build?**
Yes: run `Release artifact` with the existing tag. It reruns the checks, rebuilds from the tag,
and reattaches the three assets with `--clobber`.

## The release-check workflow

`Release check` runs when release inputs change (the config, scripts, release workflows, this
doc or `package.json`) and on `main`. It checks shell syntax and shellcheck, runs the verifier
tests, runs the release-config tests, and validates the actual config. It does not build the
panel; the full CI and the artifact job cover that.

A failure here means a release script or the release policy is broken before a tag is built,
not after.

## Commit granularity

The project prefers small, logical commits: one coherent change per commit, with tests or a
clear reason when a change is not testable. Release PRs can therefore contain many commits;
release-please groups them by type in the changelog. A PR that is one logical change can be
smaller; the rule is about reviewability, not a minimum for every diff.

## Release checklist

- [ ] Commits are conventional and the intended bump is clear.
- [ ] The release PR changelog includes the sections you expect.
- [ ] The artifact job passes verification before the release is treated as ready.
- [ ] The CDN shows the new stable version (or the sync is running).
