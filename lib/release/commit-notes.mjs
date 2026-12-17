import { redactTokenShapes } from "../shared/validate.mjs";
import { git } from "./git-minimal.mjs";

/**
 * Release notes for `version`: the commits since the previous tag. The release tag
 * for `version` must already exist, so the previous tag is the second newest.
 */
export function buildCommitNotes(version) {
  let previousTag = "";
  try {
    const tags = git(["tag", "--sort=-creatordate"]).split("\n").filter(Boolean);
    previousTag = tags[1] || "";
  } catch {
    previousTag = "";
  }

  if (!previousTag) {
    return redactTokenShapes(`## Release ${version}

Initial release.

---
*This release was automatically created by GitHub Actions*`);
  }

  let commits = "";
  try {
    commits = git(["log", `${previousTag}..HEAD`, "--pretty=format:- %s", "--no-merges"]);
  } catch {
    commits = "";
  }

  return redactTokenShapes(`## Release ${version}

### Changes since ${previousTag}

${commits}

---
*This release was automatically created by GitHub Actions*`);
}
