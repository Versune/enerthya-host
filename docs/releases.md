# Releases

Enerthya Host has two automated paths: a daily canary (a GitHub prerelease, never stable and
never on the CDN) and stable releases cut from a `vX.Y.Z` tag (draft → verified artifact →
publish). The goal is reproducible releases, verified assets, and notes that list the commits.

## Stable releases

1. **Tag or dispatch.** Push a `vX.Y.Z` tag, or run `Stable release` → `workflow_dispatch` with
   an existing tag.
2. **Draft with notes.** `stable-release.yml` checks the tag against `package.json` and creates a
   **draft** release with the commits since the previous stable tag and a Full Changelog compare.
3. **Build and verify.** It triggers `release-artifact.yml` with `publish=true`. That workflow runs
   the full checks (lint, typecheck, tests), verifies the tag, stages the release, builds and
   publishes the image by digest, creates the archive with reproducible metadata, attaches
   `enerthya-host-vX.Y.Z.tar.gz`, `SHA256SUMS` and `IMAGE`, and verifies the exact asset set.
4. **Publish and sync.** After the assets are verified, the artifact job publishes the draft and
   starts the CDN sync. If anything fails, the draft remains: nothing public is published without
   assets. Re-run the stable workflow (it updates the draft) or the artifact to retry.

The artifact workflow can be rerun manually for an existing tag (`Release artifact` → tag, with
`publish` optional). It reattaches the same three assets with `--clobber` and re-runs the checks.

## Canary and prereleases

`.github/workflows/canary.yml` runs daily at 06:41 UTC and on manual dispatch. It runs the same
checks, stages/boots the artifact, builds and pushes a canary image, and publishes a GitHub
prerelease (`canary-<timestamp>-<run_id>`) with the archive, `SHA256SUMS` and `IMAGE`. Its notes
list the commits since the last stable tag and a compare link.

A canary is not a stable release: it does not move `latest`, does not update the CDN (the CDN
sync skips prereleases) and does not create a stable version. Use its assets to test.

## CDN

The CDN sync script (`Versune/enerthya-cdn`) selects releases that are not drafts or
prereleases and that have both the archive and `SHA256SUMS`; it keeps the three newest and
updates `files/versions.json` and `files/releases.json`. A GitHub prerelease therefore stays on
the GitHub release and does not become the CDN `latest`.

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

The artifact job fails if the tag does not match `package.json`, if the staged tree is missing a
path the installer needs, if the server does not answer `/api/health`, or if the release does not
carry exactly the three assets.

## Checks and troubleshooting

`Release check` runs on changes that can affect releases: shell syntax and shellcheck for the
scripts and tests for the asset/tag verifiers. It does not build the panel; the full CI and the
artifact job cover that.

- **Tag mismatch:** the tag and `package.json` must agree; the stable/artifact jobs stop before
  building or publishing.
- **Missing/extra asset:** the verifier compares the exact set (`IMAGE`, `SHA256SUMS`,
  `enerthya-host-vX.Y.Z.tar.gz`); rerun the artifact workflow for the tag after fixing the
  release.
- **Draft left after a failure:** the artifact run failed before publishing; inspect its log and
  re-run the stable/artifact workflow. Drafts are not public and stay off the CDN.
- **CDN not updated:** the sync runs every ten minutes and can be started manually in
  `Versune/enerthya-cdn`; without `CDN_SYNC_TOKEN` the schedule still picks the release up.
- **No stable release:** a tag must exist and the stable workflow plus the artifact run must
  succeed. A draft is not a public release.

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
and reattaches the three assets with `--clobber`. For a stable release, the stable workflow can
recreate/publish the draft after a failed attempt.

## The release-check workflow

`Release check` runs when release inputs change (scripts, release workflows, this doc or
`package.json`) and on `main`. It checks shell syntax and shellcheck, runs the verifier tests, and
validates the scripts. It does not build the panel; the full CI and the artifact job cover that.

A failure here means a release script or the release policy is broken before a tag is built, not
after.

## Commit granularity

The project prefers small, logical commits: one coherent change per commit, with tests or a clear
reason when a change is not testable. Stable notes list the commits since the previous tag, so a
release can contain many small commits without a separate changelog file. A PR that is one logical
change can be smaller; the rule is about reviewability, not a minimum for every diff.

## Release checklist

- [ ] The commit range is what you expect and the version/tag is correct.
- [ ] The stable workflow creates a draft (not a public release) and the artifact passes.
- [ ] The artifact publishes the draft and the CDN shows the new stable version (or the sync is running).
- [ ] A canary, if used, is a prerelease and does not affect `latest`/the CDN.
