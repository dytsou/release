import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { bumpPackageJsonFiles } from "./bump-package-json.mjs";

const PYPROJECT = '[project]\nname = "backend"\nversion = "0.2.0"\n';
const LOCK = [
  "version = 1",
  "",
  "[[package]]",
  'name = "backend"',
  'version = "0.2.0"',
  'source = { virtual = "." }',
  "",
  "[[package]]",
  'name = "alembic"',
  'version = "0.2.0"',
  'source = { registry = "https://pypi.org/simple" }',
  "",
].join("\n");

function makeWorkspace(files) {
  const dir = mkdtempSync(path.join(tmpdir(), "bump-pyproject-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

test("bumpPackageJsonFiles bumps pyproject.toml and the root entry of its uv.lock", () => {
  const dir = makeWorkspace({ "backend/pyproject.toml": PYPROJECT, "backend/uv.lock": LOCK });
  try {
    const bumped = bumpPackageJsonFiles({ workspace: dir, paths: ["backend/pyproject.toml"] });
    assert.deepEqual(bumped, [{ path: "backend/pyproject.toml", version: "0.2.1" }]);
    assert.equal(
      readFileSync(path.join(dir, "backend/pyproject.toml"), "utf8"),
      PYPROJECT.replace('"0.2.0"', '"0.2.1"'),
    );
    assert.equal(
      readFileSync(path.join(dir, "backend/uv.lock"), "utf8"),
      LOCK.replace('name = "backend"\nversion = "0.2.0"', 'name = "backend"\nversion = "0.2.1"'),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bumpPackageJsonFiles writes nothing when uv.lock is out of step", () => {
  const packageJson = '{ "version": "1.0.0" }\n';
  const dir = makeWorkspace({
    "package.json": packageJson,
    "backend/pyproject.toml": PYPROJECT,
    "backend/uv.lock": LOCK.replace('version = "0.2.0"\nsource = { virtual', 'version = "0.1.0"\nsource = { virtual'),
  });
  try {
    assert.throws(
      () =>
        bumpPackageJsonFiles({
          workspace: dir,
          paths: ["package.json", "backend/pyproject.toml"],
        }),
      /does not match pyproject.toml 0.2.0/,
    );
    assert.equal(readFileSync(path.join(dir, "package.json"), "utf8"), packageJson);
    assert.equal(readFileSync(path.join(dir, "backend/pyproject.toml"), "utf8"), PYPROJECT);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bumpPackageJsonFiles edits only pyproject.toml when there is no uv.lock", () => {
  const dir = makeWorkspace({ "pyproject.toml": PYPROJECT });
  try {
    const bumped = bumpPackageJsonFiles({ workspace: dir, paths: ["pyproject.toml"] });
    assert.deepEqual(bumped, [{ path: "pyproject.toml", version: "0.2.1" }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI bumps a pyproject.toml and reports its version", () => {
  const dir = makeWorkspace({ "backend/pyproject.toml": PYPROJECT, "backend/uv.lock": LOCK });
  const outputFile = path.join(dir, "github-output.txt");
  writeFileSync(outputFile, "");
  try {
    const script = fileURLToPath(new URL("./bump-package-json.mjs", import.meta.url));
    execFileSync(process.execPath, [script], {
      env: {
        ...process.env,
        INPUT_PACKAGE_JSON_PATH: "backend/pyproject.toml",
        GITHUB_WORKSPACE: dir,
        GITHUB_OUTPUT: outputFile,
      },
      stdio: "pipe",
    });
    const output = readFileSync(outputFile, "utf8");
    assert.match(output, /^version=0\.2\.1$/m);
    assert.match(output, /^uv_lock_dirs=backend$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
