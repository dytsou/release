import { assertSemverVersion, COMMIT_SHA } from "../shared/validate.mjs";

/**
 * Decide whether a finished CI run should release the commit it tested.
 *
 * It releases only when the run succeeded on a push and the package version has
 * no release tag yet. The tag records what was released, so a later green run
 * still releases a version whose own run was cancelled or failed. The checkout
 * must be the tested commit, so the version and the tag come from that code.
 */
export function detectUnreleasedVersion({
  event = "",
  conclusion = "",
  headSha = "",
  checkedOutSha = "",
  currentVersion,
  tagExists = () => false,
} = {}) {
  const current = assertSemverVersion(String(currentVersion ?? ""));
  if (event !== "push") {
    return {
      release: false,
      reason: `the CI run came from ${event || "an unknown event"}, not a push`,
    };
  }
  if (conclusion !== "success") {
    return {
      release: false,
      reason: `the CI run concluded ${conclusion || "without a result"}`,
    };
  }
  const tested = String(headSha).toLowerCase();
  const checked = String(checkedOutSha).toLowerCase();
  if (!COMMIT_SHA.test(tested) || checked !== tested) {
    throw new Error(
      `Checked out ${checkedOutSha || "an unknown commit"}, but CI tested ${headSha || "an unknown commit"}. Check out github.event.workflow_run.head_sha.`,
    );
  }
  if (tagExists()) {
    return { release: false, reason: `v${current} is already released` };
  }
  return { release: true, reason: `v${current} has no release tag yet` };
}
