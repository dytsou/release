import fs from "node:fs";
import { GIT, runGit } from "../shared/git.mjs";
import {
  assertSafeRelativePath,
  assertSemverVersion,
  COMMIT_SHA,
  redactTokenShapes,
} from "../shared/validate.mjs";

const ZERO_SHA = /^0+$/;

// Environment PATH for the git child process: root-owned system directories only.
export const TRUSTED_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";

/** Run git with TRUSTED_PATH, on top of the parent environment. Returns stdout, untrimmed. */
function trustedGit(args, { cwd, stdio = ["ignore", "pipe", "ignore"] } = {}) {
  return runGit(args, { cwd, stdio, env: { ...process.env, PATH: TRUSTED_PATH } });
}

/**
 * Read the package version at the commit `before` (the base of the push).
 * Returns null when there is no usable base or the file is missing there.
 */
export function readPreviousVersion({
  before = "",
  packageJsonPath = "package.json",
  cwd = process.cwd(),
} = {}) {
  const base = String(before ?? "").trim();
  if (!base || ZERO_SHA.test(base)) return null;
  if (!COMMIT_SHA.test(base)) {
    throw new Error(`before must be a commit SHA (got: ${base})`);
  }
  const rel = assertSafeRelativePath(packageJsonPath, "package-json-path").replaceAll(
    "\\",
    "/",
  );
  if (!fs.existsSync(GIT)) {
    throw new Error(`git not found at ${GIT}`);
  }
  let text;
  try {
    // `<sha>:./path` resolves relative to cwd, so a working-directory works too.
    text = trustedGit(["show", `${base}:./${rel}`], { cwd });
  } catch {
    return null;
  }
  const version = JSON.parse(text).version;
  return typeof version === "string" ? version : null;
}

/**
 * Ask origin whether the release tag `v<version>` exists.
 * `git ls-remote --exit-code` exits 2 when nothing matches; other failures throw.
 */
export function remoteTagExists({ version, cwd = process.cwd() } = {}) {
  const tag = `refs/tags/v${assertSemverVersion(String(version ?? ""))}`;
  try {
    trustedGit(["ls-remote", "--exit-code", "--tags", "origin", tag], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return true;
  } catch (err) {
    if (err.status === 2) return false;
    const detail = String(err.stderr || err.message || "").trim();
    throw new Error(`Could not read tags from origin: ${redactTokenShapes(detail)}`);
  }
}

/** The commit currently checked out in `cwd`. */
export function checkedOutSha({ cwd = process.cwd() } = {}) {
  return trustedGit(["rev-parse", "HEAD"], { cwd }).trim();
}
