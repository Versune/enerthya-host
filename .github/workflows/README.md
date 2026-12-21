# Workflows

GitHub Actions reads workflows from `.github/workflows` directly; keep them flat (subfolders are
not scanned). Reusable steps live in `.github/actions`.

| Workflow | Trigger | What it does |
|---|---|---|
| `ci.yml` | push to `main`, pull requests, manual | Lint, typecheck, unit tests, build, installer and e2e jobs. |
| `canary.yml` | daily 06:41 UTC, manual | Builds a canary image and publishes a GitHub prerelease; never stable/CDN. |
| `stable-release.yml` | `vX.Y.Z` tag, manual dispatch | Creates a draft with notes, then builds/attaches/publishes after verification. |
| `release-artifact.yml` | release published, manual tag | Builds the artifact, attaches the three assets, verifies them, optionally publishes. |
| `release-check.yml` | release inputs, `main` | Shell syntax/shellcheck and the release verifier tests. |
| `canary-prune.yml` | daily 07:17 UTC, manual (dry-run) | Keeps the ten newest canaries, deletes old canaries/tags and stale drafts. |

The release flow is tag-first: `stable-release.yml` creates a draft and calls
`release-artifact.yml` with `publish=true`; a failed run leaves a draft, never a public release
without assets.
