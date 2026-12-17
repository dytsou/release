#!/usr/bin/env node
import { appendGithubOutput, assertSemverVersion } from "../shared/validate.mjs";
import { buildCommitNotes } from "./commit-notes.mjs";
import { ensureReleaseTag } from "./ensure-tag.mjs";
import { git } from "./git-minimal.mjs";
import { expandBody, resolveTag } from "./resolve-tag.mjs";
import { runAsCli } from "../shared/cli.mjs";
import { readManifest } from "../shared/manifest.mjs";

function readPackageVersion(packageJsonPath) {
  const { abs, pkg } = readManifest(packageJsonPath, process.env.GITHUB_WORKSPACE || process.cwd());
  if (typeof pkg.version !== "string" || !pkg.version.trim()) {
    throw new Error(`Missing string "version" in ${abs}`);
  }
  return assertSemverVersion(pkg.version);
}

export function isPrereleaseVersion(version) {
  return /(?:^|-)(alpha|beta|rc)(?:\.|$)/i.test(version) || version.includes("-");
}

/**
 * Sync a semver tag from package.json: create/push if missing, verify on tag push,
 * and build commit-based release notes.
 */
export function syncFromPackageJson({
  packageJsonPath = "package.json",
  ref = "",
  createMissingTag = true,
  commitNotes = true,
  extraBody = "",
} = {}) {
  const packageVersion = readPackageVersion(packageJsonPath);
  const onTag = ref.startsWith("refs/tags/");

  if (onTag) {
    const tagVersion = assertSemverVersion(ref.replace(/^refs\/tags\/v/, ""));
    if (tagVersion !== packageVersion) {
      throw new Error(
        `Version mismatch! Tag version (${tagVersion}) does not match package.json version (${packageVersion})`,
      );
    }
  }

  const tagName = `v${packageVersion}`;
  resolveTag({ tagInput: tagName }); // validate shape

  git(["fetch", "--tags"]);

  ensureReleaseTag({ tagName, packageVersion, onTag, createMissingTag });

  const resolved = resolveTag({ tagInput: tagName });
  // Prefer package.json prerelease markers (alpha/beta/rc) even without hyphenated tags.
  const prerelease = resolved.prerelease || isPrereleaseVersion(packageVersion);
  const notes = commitNotes ? buildCommitNotes(packageVersion) : "";
  const body = [notes, expandBody(extraBody, resolved)].filter(Boolean).join("\n\n");

  return {
    version: packageVersion,
    tag: resolved.tag,
    major: resolved.major,
    prerelease,
    body,
  };
}

function main() {
  const result = syncFromPackageJson({
    packageJsonPath: process.env.INPUT_PACKAGE_JSON_PATH || "package.json",
    ref: process.env.GITHUB_REF || "",
    createMissingTag: (process.env.INPUT_CREATE_MISSING_TAG || "true") === "true",
    commitNotes: (process.env.INPUT_COMMIT_NOTES || "true") === "true",
    extraBody: process.env.INPUT_BODY || "",
  });

  const out = process.env.GITHUB_OUTPUT;
  if (out) {
    appendGithubOutput(out, "version", result.version);
    appendGithubOutput(out, "tag", result.tag);
    appendGithubOutput(out, "major", result.major);
    appendGithubOutput(out, "prerelease", String(result.prerelease));
    appendGithubOutput(out, "body", result.body);
  }
  console.log(
    `Synced tag=${result.tag} version=${result.version} prerelease=${result.prerelease}`,
  );
}

runAsCli(import.meta.url, main);
