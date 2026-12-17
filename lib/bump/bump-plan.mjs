import fs from "node:fs";
import path from "node:path";
import { assertSemverVersion } from "../shared/validate.mjs";
import {
  bumpPyprojectVersionText,
  bumpUvLockRootVersionText,
  readPyprojectName,
} from "./pyproject-version.mjs";
import { isPyproject } from "./version-inputs.mjs";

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
