#!/usr/bin/env node
import {
  appendGithubOutput,
  assertNpmPackageName,
  assertNpmScope,
  assertSemverVersion,
} from "../shared/validate.mjs";
import { readManifest } from "../shared/manifest.mjs";
import { runAsCli } from "../shared/cli.mjs";

export function readPackageMeta(packageJsonPath = "package.json") {
  // Prefer cwd so composite `working-directory` is honored.
  const { abs, pkg } = readManifest(packageJsonPath, process.cwd());
  if (typeof pkg.name !== "string" || !pkg.name.trim()) {
    throw new Error(`Missing string "name" in ${abs}`);
  }
  if (typeof pkg.version !== "string" || !pkg.version.trim()) {
    throw new Error(`Missing string "version" in ${abs}`);
  }
  const name = assertNpmPackageName(pkg.name);
  const version = assertSemverVersion(pkg.version);
  const scope = assertNpmScope(name.startsWith("@") ? name.split("/")[0] : "");
  return { name, version, scope };
}

function main() {
  const meta = readPackageMeta(process.env.INPUT_PACKAGE_JSON_PATH || "package.json");
  const out = process.env.GITHUB_OUTPUT;
  if (out) {
    appendGithubOutput(out, "name", meta.name);
    appendGithubOutput(out, "version", meta.version);
    appendGithubOutput(out, "scope", meta.scope);
  }
  console.log(`Package ${meta.name}@${meta.version} (scope=${meta.scope || "(none)"})`);
}

runAsCli(import.meta.url, main);
