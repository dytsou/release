#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../shared/common.sh"

TAG="${INPUT_TAG:?tag required}"
MAJOR="${INPUT_MAJOR:?major required}"

if [[ ! "${TAG}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
  die "Invalid tag: ${TAG}"
fi
if [[ ! "${MAJOR}" =~ ^v[0-9]+$ ]]; then
  die "Invalid major tag: ${MAJOR}"
fi

git fetch origin "refs/tags/${TAG}:refs/tags/${TAG}"
git tag -f "$MAJOR" "$TAG"
git push -f origin "refs/tags/${MAJOR}"
echo "Moved major tag ${MAJOR} → ${TAG}"
