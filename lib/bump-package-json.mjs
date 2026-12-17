#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  appendGithubOutput,
  assertSafeRelativePath,
  assertSemverVersion,
} from "./validate.mjs";
import {
  bumpPyprojectVersionText,
  bumpUvLockRootVersionText,
  readPyprojectName,
} from "./pyproject-version.mjs";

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
 * A line may also hold several paths separated by commas, unless the whole line
 * names an existing file, which is then used as written, so a file name may contain
 * commas. Blank entries are ignored; paths that normalize to the same file are
 * listed once.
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

/** A pyproject.toml keeps its version under [project] instead of a JSON "version". */
function isPyproject(rel) {
  return path.posix.basename(rel) === "pyproject.toml";
}

function planPackageJson(rel, filePath) {
  const pkg = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (typeof pkg.version !== "string") {
    throw new TypeError(`Missing string "version" in ${filePath}`);
  }
  const next = assertSemverVersion(bumpPatchVersion(pkg.version));
  pkg.version = next;
  return { rel, next, writes: [{ filePath, content: `${JSON.stringify(pkg, null, 2)}\n` }] };
}

function planPyproject(rel, filePath) {
  const text = fs.readFileSync(filePath, "utf8");
  const bumped = bumpPyprojectVersionText(text, (from) =>
    assertSemverVersion(bumpPatchVersion(from)),
  );
  const writes = [{ filePath, content: bumped.text }];

  // uv records the project's own version in uv.lock. Update it in the same change so
  // `uv sync --locked` still passes.
  const lockPath = path.join(path.dirname(filePath), "uv.lock");
  if (fs.existsSync(lockPath)) {
    const name = readPyprojectName(text);
    if (!name) {
      throw new Error(`${rel} must set [project].name to update uv.lock`);
    }
    const lockText = fs.readFileSync(lockPath, "utf8");
    writes.push({
      filePath: lockPath,
      content: bumpUvLockRootVersionText(lockText, { name, from: bumped.from, to: bumped.to }),
    });
  }
  return { rel, next: bumped.to, writes };
}

/**
 * Bump the patch version of every listed version file: a package.json, or a
 * pyproject.toml (plus the root entry of a sibling uv.lock). Every file is planned
 * before any file is written, so one bad file leaves the others untouched.
 * Returns `{ path, version }` for each file, in the order given.
 */
export function bumpPackageJsonFiles({ workspace, paths }) {
  const plans = paths.map((rel) => {
    const filePath = path.resolve(workspace, rel);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Version file not found: ${filePath}`);
    }
    return isPyproject(rel) ? planPyproject(rel, filePath) : planPackageJson(rel, filePath);
  });

  for (const plan of plans) {
    for (const { filePath, content } of plan.writes) {
      fs.writeFileSync(filePath, content);
    }
  }

  return plans.map(({ rel, next }) => ({ path: rel, version: next }));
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
