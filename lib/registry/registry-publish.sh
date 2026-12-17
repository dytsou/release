#!/usr/bin/env bash
# Publish (or skip) one registry: npmjs | github-packages
set -euo pipefail

REGISTRY_KIND="${INPUT_REGISTRY_KIND:?registry-kind required}" # npmjs | github-packages
PACKAGE_NAME="${INPUT_PACKAGE_NAME:?}"
PACKAGE_VERSION="${INPUT_PACKAGE_VERSION:?}"
PACKAGE_SCOPE="${INPUT_PACKAGE_SCOPE:-}"
NODE_AUTH_TOKEN="${NODE_AUTH_TOKEN:-}"
NPM_ACCESS="${INPUT_NPM_ACCESS:-public}"
SKIP_IF_EXISTS="${INPUT_SKIP_IF_EXISTS:-true}"
INSTALL_DEPS="${INPUT_INSTALL_DEPS:-true}"
VERIFY_PACK="${INPUT_VERIFY_PACK:-true}"
DIST_TAG_INPUT="${INPUT_DIST_TAG:-auto}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

source "${SCRIPT_DIR}/../shared/common.sh"
# shellcheck source=registry-setup.sh
source "${SCRIPT_DIR}/registry-setup.sh"

# True when the exact version is already on REGISTRY_URL.
version_on_registry() {
  npm view "${PACKAGE_NAME}@${PACKAGE_VERSION}" version --registry="${REGISTRY_URL}" >/dev/null 2>&1
}

prepare_package() {
  if [[ "${INSTALL_DEPS}" == "true" ]]; then
    pnpm install --frozen-lockfile --ignore-scripts
  fi
  if [[ "${VERIFY_PACK}" == "true" ]]; then
    # pnpm doesn't support publish --dry-run; pack then remove tarball
    pnpm pack
    rm -f ./*.tgz || true
  fi
}

configure_npm() {
  if [[ -n "${PACKAGE_SCOPE}" ]]; then
    npm config set "${PACKAGE_SCOPE}:registry" "${REGISTRY_URL}"
  fi
  npm config set registry "${REGISTRY_URL}"
  # With trusted publishing, no token is written: an empty _authToken would block the OIDC exchange.
  if [[ "${USE_TRUSTED_PUBLISHING}" == "false" ]]; then
    npm config set "//${REGISTRY_URL#https://}/:_authToken" "${NODE_AUTH_TOKEN}"
  fi
}

# Returns pnpm publish's status. `if` callers keep set -e from ending the script.
run_pnpm_publish() {
  if [[ "${REGISTRY_KIND}" == "npmjs" ]]; then
    pnpm publish --access "${NPM_ACCESS}" --no-git-checks --tag "${DIST_TAG}" --registry "${REGISTRY_URL}"
  else
    pnpm publish --no-git-checks --tag "${DIST_TAG}" --registry "${REGISTRY_URL}"
  fi
}

main() {
  validate_inputs
  DIST_TAG="$(node "${SCRIPT_DIR}/resolve-dist-tag.mjs" "${PACKAGE_VERSION}" "${DIST_TAG_INPUT}")"
  echo "Publishing ${PACKAGE_VERSION} to ${REGISTRY_KIND:-registry} under dist-tag '${DIST_TAG}'."
  check_credentials
  set_registry_url

  local exists=false
  if version_on_registry; then
    exists=true
  fi
  set_output exists "${exists}"
  set_output registry "${REGISTRY_URL}"

  if [[ "${exists}" == "true" && "${SKIP_IF_EXISTS}" == "true" ]]; then
    set_output skipped true
    set_output published false
    echo "Version ${PACKAGE_VERSION} already exists on ${REGISTRY_KIND}; skipping."
    exit 0
  fi

  set_output skipped false
  prepare_package
  configure_npm

  if run_pnpm_publish; then
    set_output published true
    echo "Published ${PACKAGE_NAME}@${PACKAGE_VERSION} to ${REGISTRY_KIND} (dist-tag ${DIST_TAG})"
    exit 0
  fi

  # Race: another publish may have landed between check and publish
  if version_on_registry; then
    set_output published false
    set_output skipped true
    echo "Version already exists after publish attempt; treating as skip."
    exit 0
  fi

  set_output published false
  die "Publish to ${REGISTRY_KIND} failed"
}

main
