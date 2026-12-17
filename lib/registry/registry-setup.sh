# Input checks, credential rules, and registry selection for registry-publish.sh.
# Sourced by that script, which sets the INPUT_* variables and NODE_AUTH_TOKEN first.

# Trust-boundary allowlists (defense in depth; Node meta step validates first).
validate_inputs() {
  if [[ ! "${PACKAGE_NAME}" =~ ^(@[A-Za-z0-9][A-Za-z0-9._-]*/)?[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
    die "Invalid package name for publish"
  fi
  if [[ ! "${PACKAGE_VERSION}" =~ ^[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.-]+)?$ ]]; then
    die "Invalid package version for publish"
  fi
  if [[ -n "${PACKAGE_SCOPE}" && ! "${PACKAGE_SCOPE}" =~ ^@[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
    die "Invalid package scope for publish"
  fi
  if [[ "${NPM_ACCESS}" != "public" && "${NPM_ACCESS}" != "restricted" ]]; then
    die "npm-access must be public or restricted"
  fi
}

# npmjs may publish without a token: trusted publishing exchanges the GitHub OIDC
# token (requires `permissions: id-token: write`). GitHub Packages always needs one.
# Sets USE_TRUSTED_PUBLISHING.
check_credentials() {
  USE_TRUSTED_PUBLISHING=false
  if [[ -n "${NODE_AUTH_TOKEN}" ]]; then
    return
  fi
  if [[ "${REGISTRY_KIND}" != "npmjs" ]]; then
    die "token is required for ${REGISTRY_KIND}"
  fi
  if [[ -z "${ACTIONS_ID_TOKEN_REQUEST_URL:-}" ]]; then
    die "npm-token is empty and no GitHub OIDC token is available; add 'permissions: id-token: write' for trusted publishing"
  fi
  USE_TRUSTED_PUBLISHING=true
}

# Sets REGISTRY_URL from REGISTRY_KIND.
set_registry_url() {
  case "${REGISTRY_KIND}" in
    npmjs) REGISTRY_URL="https://registry.npmjs.org" ;;
    github-packages) REGISTRY_URL="https://npm.pkg.github.com" ;;
    *) die "Unknown registry-kind: ${REGISTRY_KIND}" ;;
  esac
}
