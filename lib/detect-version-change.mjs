#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  appendGithubOutput,
  assertSafeRelativePath,
  assertSemverVersion,
  redactTokenShapes,
} from "./validate.mjs";

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const ZERO_SHA = /^0+$/;
// Values of the version-check `release-when` input. The default keeps the behavior of earlier releases.
const RELEASE_WHEN_MODES = new Set(["version-change", "unreleased-version"]);

// git is run by absolute path, so no PATH lookup can pick a different binary.
export const GIT = "/usr/bin/git";
// Environment PATH for the git child process: root-owned system directories only.
export const TRUSTED_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";

/**
 * Decide whether a run should release.
 *
 * A manual run always releases. A push releases only when the package version
 * differs from the version at the base of the push. A missing base (new branch,
 * first commit, history not fetched) counts as a change.
 */
export function detectVersionChange({
  eventName = "",
  currentVersion,
  previousVersion = null,
} = {}) {
  const current = assertSemverVersion(String(currentVersion ?? ""));
  if (eventName === "workflow_dispatch") {
    return { release: true, reason: `manual run for ${current}` };
  }
  if (previousVersion === null) {
    return { release: true, reason: `no previous version; releasing ${current}` };
  }
  if (previousVersion === current) {
    return { release: false, reason: `version ${current} is unchanged` };
  }
  return {
    release: true,
    reason: `version changed from ${previousVersion} to ${current}`,
  };
}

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
  if (!SHA.test(tested) || checked !== tested) {
    throw new Error(
      `Checked out ${checkedOutSha || "an unknown commit"}, but CI tested ${headSha || "an unknown commit"}. Check out github.event.workflow_run.head_sha.`,
    );
  }
  if (tagExists()) {
    return { release: false, reason: `v${current} is already released` };
  }
  return { release: true, reason: `v${current} has no release tag yet` };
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
  if (!SHA.test(base)) {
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
    text = execFileSync(GIT, ["show", `${base}:./${rel}`], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, PATH: TRUSTED_PATH },
      stdio: ["ignore", "pipe", "ignore"],
    });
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
    execFileSync(GIT, ["ls-remote", "--exit-code", "--tags", "origin", tag], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, PATH: TRUSTED_PATH },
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
  return execFileSync(GIT, ["rev-parse", "HEAD"], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PATH: TRUSTED_PATH },
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

function readWorkflowRun(eventPath) {
  if (!eventPath) throw new Error("GITHUB_EVENT_PATH is not set");
  const run = JSON.parse(fs.readFileSync(eventPath, "utf8")).workflow_run;
  if (!run) throw new Error("The workflow_run event has no workflow_run payload");
  return run;
}

function main() {
  const packageJsonPath = process.env.INPUT_PACKAGE_JSON_PATH || "package.json";
  const abs = path.resolve(
    process.cwd(),
    assertSafeRelativePath(packageJsonPath, "package-json-path"),
  );
  const currentVersion = JSON.parse(fs.readFileSync(abs, "utf8")).version;
  const eventName = process.env.GITHUB_EVENT_NAME || "";
  const releaseWhen = process.env.INPUT_RELEASE_WHEN || "version-change";
  if (!RELEASE_WHEN_MODES.has(releaseWhen)) {
    throw new Error(`Unknown release-when: ${JSON.stringify(releaseWhen)}`);
  }

  let result;
  if (releaseWhen === "unreleased-version") {
    if (eventName !== "workflow_run") {
      throw new Error(
        `release-when unreleased-version needs a workflow_run event, got ${eventName || "none"}`,
      );
    }
    const run = readWorkflowRun(process.env.GITHUB_EVENT_PATH);
    result = detectUnreleasedVersion({
      event: run.event,
      conclusion: run.conclusion,
      headSha: run.head_sha,
      checkedOutSha: checkedOutSha(),
      currentVersion,
      // Called only when the CI run succeeded on a push, so origin is not asked otherwise.
      tagExists: () => remoteTagExists({ version: currentVersion }),
    });
  } else {
    const previousVersion = readPreviousVersion({
      before: process.env.INPUT_BEFORE || "",
      packageJsonPath,
    });
    result = detectVersionChange({ eventName, currentVersion, previousVersion });
  }

  const out = process.env.GITHUB_OUTPUT;
  if (out) appendGithubOutput(out, "release", String(result.release));
  console.log(`${result.release ? "Releasing" : "Skipping release"}: ${result.reason}`);
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    main();
  } catch (err) {
    console.error(`::error::${err.message}`);
    process.exit(1);
  }
}
