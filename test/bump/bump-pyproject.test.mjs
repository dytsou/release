import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { bumpPackageJsonFiles } from "../../lib/bump/bump-package-json.mjs";
import { parseEcosystems, parsePackageJsonPaths, parsePyprojectPaths } from "../../lib/bump/version-inputs.mjs";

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
    const script = fileURLToPath(new URL("../../lib/bump/bump-package-json.mjs", import.meta.url));
    execFileSync(process.execPath, [script], {
      env: {
        ...process.env,
        INPUT_ECOSYSTEMS: "python",
        INPUT_PYPROJECT_PATH: "backend/pyproject.toml",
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

function runBump(dir, outputFile, env) {
  const script = fileURLToPath(new URL("../../lib/bump/bump-package-json.mjs", import.meta.url));
  execFileSync(process.execPath, [script], {
    env: {
      ...process.env,
      INPUT_ECOSYSTEMS: "",
      INPUT_PACKAGE_JSON_PATH: "",
      INPUT_PYPROJECT_PATH: "",
      GITHUB_WORKSPACE: dir,
      GITHUB_OUTPUT: outputFile,
      ...env,
    },
    stdio: "pipe",
  });
}

const NPM_JSON = '{ "version": "1.0.0" }\n';

test("parseEcosystems defaults to npm and rejects unknown names", () => {
  assert.deepEqual(parseEcosystems(""), ["npm"]);
  assert.deepEqual(parseEcosystems(undefined), ["npm"]);
  assert.deepEqual(parseEcosystems("python, npm\npython"), ["python", "npm"]);
  assert.throws(() => parseEcosystems("go"), /Unknown ecosystem "go"/);
});

test("parsePackageJsonPaths rejects a pyproject.toml and parsePyprojectPaths rejects a package.json", () => {
  assert.throws(() => parsePackageJsonPaths("backend/pyproject.toml"), /belongs in pyproject-path/);
  assert.throws(() => parsePyprojectPaths("package.json"), /is not a pyproject.toml/);
});

test("CLI bumps only npm by default, even when a pyproject.toml exists", () => {
  const dir = makeWorkspace({ "package.json": NPM_JSON, "pyproject.toml": PYPROJECT });
  const outputFile = path.join(dir, "github-output.txt");
  writeFileSync(outputFile, "");
  try {
    runBump(dir, outputFile, {});
    assert.equal(readFileSync(path.join(dir, "package.json"), "utf8"), '{\n  "version": "1.0.1"\n}\n');
    assert.equal(readFileSync(path.join(dir, "pyproject.toml"), "utf8"), PYPROJECT);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI bumps only python when ecosystems is python", () => {
  const dir = makeWorkspace({ "package.json": NPM_JSON, "pyproject.toml": PYPROJECT });
  const outputFile = path.join(dir, "github-output.txt");
  writeFileSync(outputFile, "");
  try {
    runBump(dir, outputFile, { INPUT_ECOSYSTEMS: "python" });
    assert.equal(readFileSync(path.join(dir, "package.json"), "utf8"), NPM_JSON);
    assert.equal(readFileSync(path.join(dir, "pyproject.toml"), "utf8"), PYPROJECT.replace('"0.2.0"', '"0.2.1"'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI bumps both ecosystems when ecosystems lists npm and python", () => {
  const dir = makeWorkspace({ "package.json": NPM_JSON, "pyproject.toml": PYPROJECT });
  const outputFile = path.join(dir, "github-output.txt");
  writeFileSync(outputFile, "");
  try {
    runBump(dir, outputFile, { INPUT_ECOSYSTEMS: "npm,python" });
    assert.match(readFileSync(path.join(dir, "package.json"), "utf8"), /"version": "1\.0\.1"/);
    assert.match(readFileSync(path.join(dir, "pyproject.toml"), "utf8"), /version = "0\.2\.1"/);
    assert.match(readFileSync(outputFile, "utf8"), /^version=1\.0\.1$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI fails on an unknown ecosystem without writing anything", () => {
  const dir = makeWorkspace({ "package.json": NPM_JSON });
  const outputFile = path.join(dir, "github-output.txt");
  writeFileSync(outputFile, "");
  try {
    assert.throws(() => runBump(dir, outputFile, { INPUT_ECOSYSTEMS: "go" }), /Unknown ecosystem/);
    assert.equal(readFileSync(path.join(dir, "package.json"), "utf8"), NPM_JSON);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
