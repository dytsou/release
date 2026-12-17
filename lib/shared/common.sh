# Shared helpers for the action scripts. Source this file; it only defines functions.

# Report an error the way GitHub Actions shows it, then stop.
die() {
  echo "::error::$1" >&2
  exit 1
}

# Write one step output for the running step.
set_output() {
  echo "$1=$2" >>"${GITHUB_OUTPUT}"
}
