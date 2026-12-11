#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  appendGithubOutput,
  assertSafeRelativePath,
  assertSemverVersion,
} from "./validate.mjs";

/**
 * Bump the patch segment of package.json "version".
 * Does not run npm lifecycle scripts (preversion / version / postversion).
 */
export function bumpPatchVersion(version) {
  const raw = assertSemverVersion(version);
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(raw);
  if (!match) {
    throw new Error(`Invalid semver version: ${JSON.stringify(version)}`);
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  // Drop pre-release/build when bumping patch (same as prior behavior for 1.2.3-beta → still matched).
  return `${major}.${minor}.${patch + 1}`;
}

/**
 * Parse the `package-json-path` input: one or more relative paths separated by
 * newlines or commas. Blank entries are ignored; paths that normalize to the same
 * file are listed once.
 */
export function parsePackageJsonPaths(input) {
  const entries = String(input ?? "")
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length === 0) {
    return ["package.json"];
  }

  const paths = [];
  for (const entry of entries) {
    const rel = assertSafeRelativePath(entry, "package-json-path");
    const normalized = path.posix.normalize(rel.replaceAll("\\", "/"));
    if (!paths.includes(normalized)) {
      paths.push(normalized);
    }
  }
  return paths;
}

/**
 * Bump the patch version of every listed package.json. All files are read and
 * validated before any file is written, so one bad file leaves the others untouched.
 * Returns `{ path, version }` for each file, in the order given.
 */
export function bumpPackageJsonFiles({ workspace, paths }) {
  const updates = paths.map((rel) => {
    const filePath = path.resolve(workspace, rel);
    if (!fs.existsSync(filePath)) {
      throw new Error(`package.json not found: ${filePath}`);
    }

    const pkg = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (typeof pkg.version !== "string") {
      throw new TypeError(`Missing string "version" in ${filePath}`);
    }

    return { rel, filePath, pkg, next: assertSemverVersion(bumpPatchVersion(pkg.version)) };
  });

  for (const { filePath, pkg, next } of updates) {
    pkg.version = next;
    fs.writeFileSync(filePath, `${JSON.stringify(pkg, null, 2)}\n`);
  }

  return updates.map(({ rel, next }) => ({ path: rel, version: next }));
}

function main() {
  const paths = parsePackageJsonPaths(process.env.INPUT_PACKAGE_JSON_PATH);
  const workspace = process.env.GITHUB_WORKSPACE || process.cwd();
  const bumped = bumpPackageJsonFiles({ workspace, paths });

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
  }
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
