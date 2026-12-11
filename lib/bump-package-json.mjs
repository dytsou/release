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

/** True when `rel` is a safe relative path to an existing file under `workspace`. */
function isExistingFile(rel, workspace) {
  try {
    assertSafeRelativePath(rel, "package-json-path");
    return fs.statSync(path.resolve(workspace, rel)).isFile();
  } catch {
    return false;
  }
}

/**
 * Parse the `package-json-path` input: one or more relative paths, one per line.
 * A line may also hold several paths separated by commas (v1.5.0 behavior), unless
 * the whole line already names an existing file, so file names that contain a comma
 * still work as they did before v1.5.0. Blank entries are ignored; paths that
 * normalize to the same file are listed once.
 */
export function parsePackageJsonPaths(input, workspace = process.cwd()) {
  const entries = [];
  for (const line of String(input ?? "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    if (isExistingFile(trimmed, workspace)) {
      entries.push(trimmed);
    } else {
      entries.push(...trimmed.split(",").map((entry) => entry.trim()).filter(Boolean));
    }
  }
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
  const workspace = process.env.GITHUB_WORKSPACE || process.cwd();
  const paths = parsePackageJsonPaths(process.env.INPUT_PACKAGE_JSON_PATH, workspace);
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
