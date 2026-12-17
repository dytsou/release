#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../shared/common.sh"

BASE_BRANCH="${INPUT_BASE_BRANCH:-main}"

# Branch / ref name only (no shell metacharacters or path escape).
if [[ ! "${BASE_BRANCH}" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]]; then
  die "Invalid base-branch: ${BASE_BRANCH}"
fi
if [[ "${BASE_BRANCH}" == *..* ]]; then
  die "Invalid base-branch (contains '..'): ${BASE_BRANCH}"
fi

git fetch "origin" "${BASE_BRANCH}" --tags

if ! git rev-parse --verify "origin/${BASE_BRANCH}" >/dev/null 2>&1; then
  die "Could not resolve origin/${BASE_BRANCH}"
fi

LATEST_TAG="$(git tag --merged "origin/${BASE_BRANCH}" --sort=-version:refname | head -n1 || true)"
if [[ -z "${LATEST_TAG}" ]]; then
  echo "No tags on ${BASE_BRANCH}'s history yet; continuing (no baseline tag to compare)."
  exit 0
fi

COUNT="$(git rev-list --count "${LATEST_TAG}..origin/${BASE_BRANCH}")"
if [[ "${COUNT}" -eq 0 ]]; then
  die "${BASE_BRANCH} has no commits after tag '${LATEST_TAG}'. Merge or push changes before bumping the patch version."
fi

echo "${BASE_BRANCH} is ${COUNT} commit(s) ahead of tag '${LATEST_TAG}'."
