import { git } from "./git-minimal.mjs";

/**
 * Make sure `tagName` exists in this repository. A tag push must already carry the
 * tag. Otherwise the tag is created and pushed, unless createMissingTag is false.
 */
export function ensureReleaseTag({ tagName, packageVersion, onTag, createMissingTag }) {
  let tagExists = false;
  try {
    git(["rev-parse", tagName]);
    tagExists = true;
  } catch {
    tagExists = false;
  }

  if (tagExists) {
    console.log(`Tag ${tagName} already exists`);
    return;
  }
  if (onTag) {
    throw new Error(`Tag ${tagName} should exist when triggered by a tag push`);
  }
  if (!createMissingTag) {
    throw new Error(`Tag ${tagName} does not exist (create-missing-tag=false)`);
  }
  git(["config", "user.name", "github-actions[bot]"]);
  git(["config", "user.email", "github-actions[bot]@users.noreply.github.com"]);
  git(["tag", "-a", tagName, "-m", `Release ${packageVersion}`]);
  git(["push", "origin", tagName]);
  console.log(`Created and pushed tag: ${tagName}`);
}
