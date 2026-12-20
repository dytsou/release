import fs from "node:fs";
import path from "node:path";
import { assertSafeRelativePath } from "../shared/validate.mjs";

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
function parseVersionPaths(input, workspace = process.cwd(), label = "path") {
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

/** A pyproject.toml keeps its version under [project] instead of a JSON "version". */
export function isPyproject(rel) {
  return path.posix.basename(rel) === "pyproject.toml";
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

/**
 * Parse `json-path` for the `json` ecosystem: `path` or `path#dotted.key`, the key
 * naming the string version to bump (default `version`). Other keys stay as they are.
 * Returns `{ rel, keys }` per entry.
 */
export function parseJsonPaths(input, workspace = process.cwd()) {
  return parseVersionPaths(input, workspace, "json-path").map((spec) => {
    const hash = spec.indexOf("#");
    const rel = hash === -1 ? spec : spec.slice(0, hash);
    const keys = hash === -1 ? ["version"] : spec.slice(hash + 1).split(".");
    if (!rel || keys.some((key) => !key)) {
      throw new Error(`json-path entry must be path or path#dotted.key: ${JSON.stringify(spec)}`);
    }
    return { rel, keys };
  });
}

const SUPPORTED_ECOSYSTEMS = ["npm", "python", "json"];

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
