#!/usr/bin/env node
import fs from "node:fs";
import { appendGithubOutput, assertSemverVersion } from "../shared/validate.mjs";
import { detectUnreleasedVersion } from "./detect-unreleased-version.mjs";
import { checkedOutSha, readPreviousVersion, remoteTagExists } from "./git-trusted.mjs";
import { readManifest } from "../shared/manifest.mjs";
import { runAsCli } from "../shared/cli.mjs";

// Values of the version-check `release-when` input. The default keeps the behavior of earlier releases.
const RELEASE_WHEN_MODES = new Set(["version-change", "unreleased-version"]);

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

function readWorkflowRun(eventPath) {
  if (!eventPath) throw new Error("GITHUB_EVENT_PATH is not set");
  const run = JSON.parse(fs.readFileSync(eventPath, "utf8")).workflow_run;
  if (!run) throw new Error("The workflow_run event has no workflow_run payload");
  return run;
}

function main() {
  const packageJsonPath = process.env.INPUT_PACKAGE_JSON_PATH || "package.json";
  const { pkg } = readManifest(packageJsonPath, process.cwd());
  const currentVersion = pkg.version;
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

runAsCli(import.meta.url, main);
