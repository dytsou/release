#!/usr/bin/env node
import path from "node:path";
import { appendGithubOutput } from "../shared/validate.mjs";
import { planVersionBumps, writeVersionBumps } from "./bump-plan.mjs";
import {
  parseEcosystems,
  parseJsonPaths,
  parsePackageJsonPaths,
  parsePyprojectPaths,
} from "./version-inputs.mjs";
import { runAsCli } from "../shared/cli.mjs";

/**
 * Bump the patch version of every listed version file, all or nothing at planning
 * time. Returns `{ path, version }` for each file, in the order given.
 */
export function bumpPackageJsonFiles({ workspace, paths, jsonPaths = [] }) {
  return writeVersionBumps(planVersionBumps({ workspace, paths, jsonPaths }));
}

function main() {
  const workspace = process.env.GITHUB_WORKSPACE || process.cwd();
  const ecosystems = parseEcosystems(process.env.INPUT_ECOSYSTEMS);
  const paths = [];
  if (ecosystems.includes("npm")) {
    paths.push(
      ...parsePackageJsonPaths(process.env.INPUT_PACKAGE_JSON_PATH || "package.json", workspace),
    );
  }
  if (ecosystems.includes("python")) {
    paths.push(
      ...parsePyprojectPaths(process.env.INPUT_PYPROJECT_PATH || "pyproject.toml", workspace),
    );
  }
  const jsonPaths = ecosystems.includes("json")
    ? parseJsonPaths(process.env.INPUT_JSON_PATH, workspace)
    : [];
  if (paths.length + jsonPaths.length === 0) {
    throw new Error(`No version files listed for ecosystems: ${ecosystems.join(", ")}`);
  }
  const plans = planVersionBumps({ workspace, paths, jsonPaths });
  const bumped = writeVersionBumps(plans);

  for (const { path: rel, version } of bumped) {
    console.log(`${rel}: ${version}`);
  }

  const out = process.env.GITHUB_OUTPUT;
  if (out) {
    // `version` is the first listed file; PR titles use it.
    appendGithubOutput(out, "version", bumped[0].version);
    appendGithubOutput(
      out,
      "versions",
      bumped.map(({ path: rel, version }) => `${rel}: ${version}`).join("\n"),
    );
    // Directories whose uv.lock was rewritten. The caller runs `uv lock --check` there.
    const uvLockDirs = plans.flatMap((plan) =>
      plan.uvLockRel ? [path.posix.dirname(plan.uvLockRel)] : [],
    );
    appendGithubOutput(out, "uv_lock_dirs", uvLockDirs.join("\n"));
  }
}

runAsCli(import.meta.url, main);
