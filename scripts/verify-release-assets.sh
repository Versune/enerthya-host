#!/usr/bin/env bash
# Verify the exact asset set of a published Enerthya Host release.
#
#   scripts/verify-release-assets.sh <tag> <assets.json>
#
# <assets.json> is the output of `gh release view <tag> --json assets`. The
# release must carry exactly the archive, its checksum and the image digest:
# no more, no less.
set -euo pipefail

tag=${1:-}
assets=${2:-}

if [ -z "$tag" ] || [ -z "$assets" ]; then
  echo "usage: $0 <tag> <assets.json>" >&2
  exit 2
fi

if [ ! -f "$assets" ]; then
  echo "::error::assets file not found: $assets" >&2
  exit 1
fi

# The set is the contract; order and extras do not matter.
expected="IMAGE
SHA256SUMS
enerthya-host-${tag}.tar.gz"
actual=$(python3 - "$assets" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as fh:
    data = json.load(fh)
print("\n".join(sorted(asset["name"] for asset in data.get("assets", []))))
PY
)

if [ "$actual" != "$expected" ]; then
  echo "::error::release $tag has unexpected assets:"
  echo "$actual" | sed 's/^/  - /'
  echo "expected:" >&2
  echo "$expected" | sed 's/^/  - /' >&2
  exit 1
fi

echo "release $tag carries exactly: $(echo "$expected" | tr '\n' ',' | sed 's/,$//')"
