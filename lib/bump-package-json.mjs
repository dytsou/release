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
 * Bump the patch segment of a semver version string.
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
 * Parse a path input: one or more relative paths, one per line. A line may also hold
 * several paths separated by commas, unless the whole line names an existing file,
 * which is then used as written, so a file name may contain commas. Blank entries
 * are ignored; paths that normalize to the same file are listed once. An empty input
 * lists no paths.
 */
export function parseVersionPaths(input, workspace = process.cwd(), label = "path") {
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
    return [];
  }

  const paths = [];
  for (const entry of entries) {
    const rel = assertSafeRelativePath(entry, label);
    const normalized = path.posix.normalize(rel.replaceAll("\\", "/"));
    if (!paths.includes(normalized)) {
      paths.push(normalized);
    }
  }
  return paths;
}

/** Parse `package-json-path`: package.json files only. Empty skips the npm bump. */
export function parsePackageJsonPaths(input, workspace = process.cwd()) {
  const paths = parseVersionPaths(input, workspace, "package-json-path");
  const pyprojects = paths.filter(isPyproject);
  if (pyprojects.length > 0) {
    throw new Error(`${pyprojects.join(", ")} belongs in pyproject-path, not package-json-path`);
  }
  return paths;
}

/** Parse `pyproject-path`: pyproject.toml files only. Empty skips the Python bump. */
export function parsePyprojectPaths(input, workspace = process.cwd()) {
  const paths = parseVersionPaths(input, workspace, "pyproject-path");
  const others = paths.filter((rel) => !isPyproject(rel));
  if (others.length > 0) {
    throw new Error(`${others.join(", ")} is not a pyproject.toml; list it in package-json-path`);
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
  return {
    rel,
    next,
    writes: [{ filePath, content: `${JSON.stringify(pkg, null, 2)}\n` }],
    uvLockRel: undefined,
  };
}

function planPyproject(rel, filePath) {
  const text = fs.readFileSync(filePath, "utf8");
  const bumped = bumpPyprojectVersionText(text, (from) =>
    assertSemverVersion(bumpPatchVersion(from)),
  );
  const writes = [{ filePath, content: bumped.text }];

  // uv records the project's own version in uv.lock. Update it in the same change so
  // `uv sync --locked` still passes. The caller then checks the result with uv itself.
  let uvLockRel;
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
    uvLockRel = path.posix.join(path.posix.dirname(rel), "uv.lock");
  }
  return { rel, next: bumped.to, writes, uvLockRel };
}

/**
 * Read and plan every listed version file: a package.json, or a pyproject.toml
 * (plus the root entry of a sibling uv.lock). Nothing is written here, so one bad
 * file leaves the others untouched.
 */
export function planVersionBumps({ workspace, paths }) {
  return paths.map((rel) => {
    const filePath = path.resolve(workspace, rel);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Version file not found: ${filePath}`);
    }
    return isPyproject(rel) ? planPyproject(rel, filePath) : planPackageJson(rel, filePath);
  });
}

/** Write planned files. Returns `{ path, version }` for each version file, in order. */
export function writeVersionBumps(plans) {
  for (const plan of plans) {
    for (const { filePath, content } of plan.writes) {
      fs.writeFileSync(filePath, content);
    }
  }
  return plans.map(({ rel, next }) => ({ path: rel, version: next }));
}

/**
 * Bump the patch version of every listed version file, all or nothing at planning
 * time. Returns `{ path, version }` for each file, in the order given.
 */
export function bumpPackageJsonFiles({ workspace, paths }) {
  return writeVersionBumps(planVersionBumps({ workspace, paths }));
}

const SUPPORTED_ECOSYSTEMS = ["npm", "python"];

/**
 * Parse `ecosystems`: comma- or newline-separated names. Empty means npm only, so a
 * caller opts into every other ecosystem by naming it.
 */
export function parseEcosystems(input) {
  const names = String(input ?? "")
    .split(/[,\n]/)
    .map((name) => name.trim())
    .filter(Boolean);
  if (names.length === 0) {
    return ["npm"];
  }
  const ecosystems = [];
  for (const name of names) {
    if (!SUPPORTED_ECOSYSTEMS.includes(name)) {
      throw new Error(
        `Unknown ecosystem ${JSON.stringify(name)}; supported: ${SUPPORTED_ECOSYSTEMS.join(", ")}`,
      );
    }
    if (!ecosystems.includes(name)) {
      ecosystems.push(name);
    }
  }
  return ecosystems;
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
  if (paths.length === 0) {
    throw new Error(`No version files listed for ecosystems: ${ecosystems.join(", ")}`);
  }
  const plans = planVersionBumps({ workspace, paths });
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
