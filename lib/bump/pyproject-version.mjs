// Line-based edits for pyproject.toml and uv.lock. They change only the project
// version, so the rest of each file keeps its formatting and comments.

const TABLE_HEADER = /^\s*\[\[?\s*([^[\]]+?)\s*\]\]?\s*(?:#.*)?$/;
const PROJECT_NAME = /^\s*name\s*=\s*"([^"]+)"\s*(?:#.*)?$/;
const PROJECT_VERSION = /^(\s*version\s*=\s*)"([^"]*)"(\s*(?:#.*)?)$/;
const PROJECT_DYNAMIC = /^\s*dynamic\s*=.*"version"/;
const ROOT_SOURCE = /^source = \{ (?:editable|virtual) = "\." \}\s*$/;

/** Lines inside the [project] table, with their line numbers. */
function projectTableLines(lines) {
  let table = null;
  const found = [];
  lines.forEach((line, index) => {
    const header = TABLE_HEADER.exec(line);
    if (header) {
      table = header[1];
      return;
    }
    if (table === "project") {
      found.push({ index, line });
    }
  });
  return found;
}

/** The [project] name, or undefined when the table does not set one. */
export function readPyprojectName(text) {
  for (const { line } of projectTableLines(text.split("\n"))) {
    const match = PROJECT_NAME.exec(line);
    if (match) {
      return match[1];
    }
  }
  return undefined;
}

/**
 * Bump the single version under [project]. `bump` receives the current version
 * and returns the new one. Returns the updated text and both versions.
 */
export function bumpPyprojectVersionText(text, bump) {
  const lines = text.split("\n");
  const project = projectTableLines(lines);
  if (project.some(({ line }) => PROJECT_DYNAMIC.test(line))) {
    throw new Error('pyproject.toml lists "version" as dynamic; set [project].version explicitly');
  }
  const versions = project.filter(({ line }) => PROJECT_VERSION.test(line));
  if (versions.length !== 1) {
    throw new Error(`pyproject.toml must set [project].version exactly once, found ${versions.length}`);
  }
  const { index, line } = versions[0];
  const [, prefix, from, suffix] = PROJECT_VERSION.exec(line);
  const to = bump(from);
  lines[index] = `${prefix}"${to}"${suffix}`;
  return { text: lines.join("\n"), from, to };
}

/** PEP 503 style name comparison: case-insensitive, and runs of -_. are equal. */
export function normalizePackageName(name) {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}

/**
 * Set the version of the root project's [[package]] entry in uv.lock. The root is
 * the entry whose source is "." (virtual or editable). Refuses to write when the
 * lock does not already hold `from`, because that means it is out of step with
 * pyproject.toml.
 */
export function bumpUvLockRootVersionText(lockText, { name, from, to }) {
  const lines = lockText.split("\n");
  const starts = [];
  lines.forEach((line, index) => {
    if (line === "[[package]]") {
      starts.push(index);
    }
  });

  const roots = [];
  starts.forEach((start, n) => {
    const end = n + 1 < starts.length ? starts[n + 1] : lines.length;
    const block = lines.slice(start, end);
    const nameLine = block.find((line) => line.startsWith("name = "));
    if (!nameLine || !block.some((line) => ROOT_SOURCE.test(line))) {
      return;
    }
    const blockName = /^name = "([^"]+)"/.exec(nameLine)[1];
    if (normalizePackageName(blockName) === normalizePackageName(name)) {
      roots.push({ start, end });
    }
  });

  if (roots.length !== 1) {
    throw new Error(
      `uv.lock must have exactly one root entry for "${name}", found ${roots.length}; run uv lock`,
    );
  }
  const { start, end } = roots[0];
  const versionIndex = lines.findIndex(
    (line, index) => index >= start && index < end && line.startsWith("version = "),
  );
  if (versionIndex < 0) {
    throw new Error(`uv.lock root entry for "${name}" has no version; run uv lock`);
  }
  const current = /^version = "([^"]*)"$/.exec(lines[versionIndex]);
  if (!current || current[1] !== from) {
    throw new Error(
      `uv.lock root version ${current ? current[1] : "(unparsed)"} does not match pyproject.toml ${from}; run uv lock`,
    );
  }
  lines[versionIndex] = `version = "${to}"`;
  return lines.join("\n");
}
