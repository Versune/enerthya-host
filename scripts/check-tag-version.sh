#!/usr/bin/env bash
# Ensure a release tag matches the version in package.json.
#
#   scripts/check-tag-version.sh <tag> [package.json]
set -euo pipefail

tag=${1:-}
pkg=${2:-package.json}

if [ -z "$tag" ]; then
  echo "usage: $0 <tag> [package.json]" >&2
  exit 2
fi

if [ ! -f "$pkg" ]; then
  echo "::error::package file not found: $pkg" >&2
  exit 1
fi

want="v$(node -e 'process.stdout.write(require(process.argv[1]).version)' "$pkg")"

if [ "$tag" != "$want" ]; then
  echo "::error::tag $tag does not match $pkg ($want)" >&2
  exit 1
fi

echo "tag $tag matches $pkg ($want)"
