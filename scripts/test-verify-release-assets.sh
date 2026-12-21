#!/usr/bin/env bash
# Tests for scripts/verify-release-assets.sh.
set -euo pipefail

root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT

cat >"$root/good.json" <<'JSON'
{
  "assets": [
    { "name": "enerthya-host-v1.2.3.tar.gz" },
    { "name": "IMAGE" },
    { "name": "SHA256SUMS" }
  ]
}
JSON

cat >"$root/missing.json" <<'JSON'
{
  "assets": [
    { "name": "enerthya-host-v1.2.3.tar.gz" },
    { "name": "SHA256SUMS" }
  ]
}
JSON

cat >"$root/extra.json" <<'JSON'
{
  "assets": [
    { "name": "enerthya-host-v1.2.3.tar.gz" },
    { "name": "IMAGE" },
    { "name": "SHA256SUMS" },
    { "name": "SBOM.spdx.json" }
  ]
}
JSON

cat >"$root/wrong-tag.json" <<'JSON'
{
  "assets": [
    { "name": "enerthya-host-v1.2.2.tar.gz" },
    { "name": "IMAGE" },
    { "name": "SHA256SUMS" }
  ]
}
JSON

bash scripts/verify-release-assets.sh v1.2.3 "$root/good.json" >/dev/null

if bash scripts/verify-release-assets.sh v1.2.3 "$root/missing.json" >/dev/null 2>&1; then
  echo "expected a failure for a missing asset" >&2
  exit 1
fi

if bash scripts/verify-release-assets.sh v1.2.3 "$root/extra.json" >/dev/null 2>&1; then
  echo "expected a failure for an extra asset" >&2
  exit 1
fi

if bash scripts/verify-release-assets.sh v1.2.3 "$root/wrong-tag.json" >/dev/null 2>&1; then
  echo "expected a failure for an archive from another tag" >&2
  exit 1
fi

if bash scripts/verify-release-assets.sh v1.2.3 "$root/does-not-exist.json" >/dev/null 2>&1; then
  echo "expected a failure for a missing assets file" >&2
  exit 1
fi

cat >"$root/malformed.json" <<'JSON'
{ not json
JSON

if bash scripts/verify-release-assets.sh v1.2.3 "$root/malformed.json" >/dev/null 2>&1; then
  echo "expected a failure for malformed asset JSON" >&2
  exit 1
fi

cat >"$root/empty.json" <<'JSON'
{ "assets": [] }
JSON

if bash scripts/verify-release-assets.sh v1.2.3 "$root/empty.json" >/dev/null 2>&1; then
  echo "expected a failure for an empty asset list" >&2
  exit 1
fi

cat >"$root/duplicate.json" <<'JSON'
{
  "assets": [
    { "name": "IMAGE" },
    { "name": "IMAGE" },
    { "name": "SHA256SUMS" },
    { "name": "enerthya-host-v1.2.3.tar.gz" }
  ]
}
JSON

if bash scripts/verify-release-assets.sh v1.2.3 "$root/duplicate.json" >/dev/null 2>&1; then
  echo "expected a failure for duplicate asset names" >&2
  exit 1
fi

echo "verify-release-assets: ok"
