#!/usr/bin/env bash
# Tests for scripts/check-tag-version.sh.
set -euo pipefail

root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT

cat >"$root/package.json" <<'JSON'
{ "version": "1.2.3" }
JSON

bash scripts/check-tag-version.sh v1.2.3 "$root/package.json" >/dev/null

if bash scripts/check-tag-version.sh v1.2.4 "$root/package.json" >/dev/null 2>&1; then
  echo "expected a failure for a mismatched tag" >&2
  exit 1
fi

if bash scripts/check-tag-version.sh v1.2.3 "$root/does-not-exist.json" >/dev/null 2>&1; then
  echo "expected a failure for a missing package file" >&2
  exit 1
fi

if bash scripts/check-tag-version.sh >/dev/null 2>&1; then
  echo "expected a failure for a missing tag" >&2
  exit 1
fi

cat >"$root/no-version.json" <<'JSON'
{}
JSON

if bash scripts/check-tag-version.sh v1.2.3 "$root/no-version.json" >/dev/null 2>&1; then
  echo "expected a failure for a package without a version" >&2
  exit 1
fi

if bash scripts/check-tag-version.sh 1.2.3 "$root/package.json" >/dev/null 2>&1; then
  echo "expected a failure for a tag without the v prefix" >&2
  exit 1
fi

echo "check-tag-version: ok"
